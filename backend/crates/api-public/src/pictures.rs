//! Shared binary images for profiles, teams, tournaments and game galleries.
use crate::auth::{AppState, Claims};
use crate::error::ApiError;
use crate::store::{PictureKey, PictureKind};
use actix_web::{HttpResponse, delete, get, put, web};
use data_encoding::BASE64;
use image::{ImageDecoder, ImageFormat, Limits};
use serde::{Deserialize, Serialize};
use std::io::Cursor;
use utoipa::ToSchema;
use utoipa_actix_web::service_config::ServiceConfig;
use uuid::Uuid;

const PRESETS: [&[u8]; 8] = [
    include_bytes!("presets/1.png"),
    include_bytes!("presets/2.png"),
    include_bytes!("presets/3.png"),
    include_bytes!("presets/4.png"),
    include_bytes!("presets/5.png"),
    include_bytes!("presets/6.png"),
    include_bytes!("presets/7.png"),
    include_bytes!("presets/8.png"),
];
const MAX_BYTES: usize = 2 * 1024 * 1024;
const MAX_SIDE: u32 = 4096;

pub fn routes(cfg: &mut ServiceConfig) {
    cfg.service(defaults)
        .service(public_picture)
        .service(get_picture)
        .service(put_picture)
        .service(delete_picture);
}

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub(crate) struct PictureInput {
    /// Static PNG, JPEG or WebP, up to 2 MiB and 4096 pixels per side.
    data_url: Option<String>,
    /// Alternative to data_url. Identifier from GET /pictures/defaults.
    preset: Option<String>,
}

#[derive(Serialize, ToSchema)]
struct Picture {
    data_url: String,
}

#[derive(Serialize, ToSchema)]
struct Preset {
    id: String,
    data_url: String,
}

fn invalid() -> ApiError {
    ApiError::Validation(vec![(
        "picture",
        "Expected a preset or static PNG, JPEG or WebP up to 2 MiB and 4096 pixels per side."
            .into(),
    )])
}

impl PictureInput {
    pub(crate) async fn decode(self) -> Result<Vec<u8>, ApiError> {
        match (self.preset, self.data_url) {
            (Some(id), None) => PRESETS
                .iter()
                .enumerate()
                .find(|(i, _)| (i + 1).to_string() == id)
                .map(|(_, data)| data.to_vec())
                .ok_or_else(invalid),
            (None, Some(input)) => web::block(move || validate_image(&input))
                .await
                .map_err(ApiError::internal)?,
            _ => Err(invalid()),
        }
    }
}

fn decode_pixels(mut decoder: impl ImageDecoder, limits: Limits) -> Result<(), ApiError> {
    decoder.set_limits(limits).map_err(|_| invalid())?;
    image::DynamicImage::from_decoder(decoder).map_err(|_| invalid())?;
    Ok(())
}

fn validate_image(input: &str) -> Result<Vec<u8>, ApiError> {
    let (header, encoded) = input.split_once(',').ok_or_else(invalid)?;
    if encoded.len() > MAX_BYTES.div_ceil(3) * 4 {
        return Err(invalid());
    }
    let bytes = BASE64.decode(encoded.as_bytes()).map_err(|_| invalid())?;
    let format = image::guess_format(&bytes).map_err(|_| invalid())?;
    if bytes.len() > MAX_BYTES || header != format!("data:{};base64", format.to_mime_type()) {
        return Err(invalid());
    }
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    limits.max_alloc = Some(64 * 1024 * 1024);
    let cursor = Cursor::new(&bytes);
    match format {
        ImageFormat::Png => {
            let decoder = image::codecs::png::PngDecoder::with_limits(cursor, limits.clone())
                .map_err(|_| invalid())?;
            if decoder.is_apng().map_err(|_| invalid())? {
                return Err(invalid());
            }
            decode_pixels(decoder, limits)?;
        }
        ImageFormat::WebP => {
            let decoder = image::codecs::webp::WebPDecoder::new(cursor).map_err(|_| invalid())?;
            if decoder.has_animation() {
                return Err(invalid());
            }
            decode_pixels(decoder, limits)?;
        }
        ImageFormat::Jpeg => decode_pixels(
            image::codecs::jpeg::JpegDecoder::new(cursor).map_err(|_| invalid())?,
            limits,
        )?,
        _ => return Err(invalid()),
    }
    Ok(bytes)
}

fn data_url(format: ImageFormat, data: &[u8]) -> String {
    format!(
        "data:{};base64,{}",
        format.to_mime_type(),
        BASE64.encode(data)
    )
}

#[utoipa::path(get,path="/pictures/defaults",tag="pictures",responses((status=200,description="Available presets",body=Vec<Preset>)))]
#[get("/pictures/defaults")]
async fn defaults() -> HttpResponse {
    HttpResponse::Ok().json(
        PRESETS
            .iter()
            .enumerate()
            .map(|(i, data)| Preset {
                id: (i + 1).to_string(),
                data_url: data_url(ImageFormat::Png, data),
            })
            .collect::<Vec<_>>(),
    )
}

async fn read(state: &AppState, key: PictureKey) -> Result<HttpResponse, ApiError> {
    match state.store.picture(key).await.map_err(ApiError::internal)? {
        Some(data) => Ok(HttpResponse::Ok().json(Picture {
            data_url: data_url(
                image::guess_format(&data).map_err(ApiError::internal)?,
                &data,
            ),
        })),
        None => Ok(HttpResponse::NoContent().finish()),
    }
}

#[utoipa::path(get,path="/public/pictures/tournaments/{id}",tag="pictures",params(("id"=Uuid,Path)),responses((status=200,description="Public tournament image",body=Picture),(status=204,description="No image"),(status=404,description="Not found")))]
#[get("/public/pictures/tournaments/{id}")]
async fn public_picture(
    state: web::Data<AppState>,
    id: web::Path<Uuid>,
) -> Result<HttpResponse, ApiError> {
    crate::public_api::public_tournament(&state, *id).await?;
    read(
        &state,
        PictureKey {
            kind: PictureKind::Tournaments,
            id: *id,
            slot: 0,
        },
    )
    .await
}

#[derive(Deserialize)]
struct Slot {
    slot: Option<i16>,
}

type Resource = web::Path<(PictureKind, Uuid)>;

async fn authorize(
    state: &AppState,
    claims: &Claims,
    path: Resource,
    query: web::Query<Slot>,
    write: bool,
) -> Result<PictureKey, ApiError> {
    let (kind, id) = path.into_inner();
    let slot = query.slot.unwrap_or_default();
    if !(0..10).contains(&slot) || (kind != PictureKind::Games && query.slot.is_some()) {
        return Err(ApiError::Validation(vec![(
            "slot",
            "Only games support slots 0 through 9.".into(),
        )]));
    }
    let store = &state.store;
    match kind {
        PictureKind::Users => {
            if write && id != claims.sub {
                crate::users::require_admin(state, claims).await?;
            }
            store
                .find_user_by_id(id)
                .await
                .map_err(ApiError::internal)?
                .ok_or(ApiError::NotFound)?;
        }
        PictureKind::Games => {
            if write {
                crate::users::require_admin(state, claims).await?;
            }
            store
                .find_game(id)
                .await
                .map_err(ApiError::internal)?
                .ok_or(ApiError::NotFound)?;
        }
        PictureKind::Teams => {
            let team = store
                .find_team(id)
                .await
                .map_err(ApiError::internal)?
                .ok_or(ApiError::NotFound)?;
            if write {
                crate::teams::require_owner(claims, team.owner_id)?;
            }
        }
        PictureKind::TournamentTeams => {
            let team = store
                .find_tournament_team(id)
                .await
                .map_err(ApiError::internal)?
                .ok_or(ApiError::NotFound)?;
            crate::tournaments::visible_tournament(state, claims, team.tournament_id).await?;
            if write {
                crate::teams::require_owner(claims, team.owner_id)?;
                if crate::external::is_external(state, team.tournament_id).await? {
                    return Err(ApiError::ExternallyManaged);
                }
            }
        }
        PictureKind::Tournaments => {
            let tournament = crate::tournaments::visible_tournament(state, claims, id).await?;
            if write {
                crate::tournament_access::require_manage(state, claims, &tournament).await?;
                if crate::external::is_external(state, id).await? {
                    return Err(ApiError::ExternallyManaged);
                }
            }
        }
    }
    Ok(PictureKey { kind, id, slot })
}

async fn save(
    state: &AppState,
    key: PictureKey,
    bytes: Option<Vec<u8>>,
) -> Result<HttpResponse, ApiError> {
    if !state
        .store
        .set_picture(key, bytes)
        .await
        .map_err(ApiError::internal)?
    {
        return Err(ApiError::NotFound);
    }
    Ok(HttpResponse::NoContent().finish())
}

#[utoipa::path(get,path="/pictures/{kind}/{id}",tag="pictures",security(("bearer"=[])),
params(("kind"=PictureKind,Path),("id"=Uuid,Path),("slot"=Option<i16>,Query,description="Game slot, 0 through 9")),

responses((status=200,description="Image",body=Picture),(status=204,description="No image"),(status=400,description="Invalid input"),(status=401,description="Unauthorized"),(status=403,description="Forbidden"),(status=404,description="Not found")))]
#[get("/pictures/{kind}/{id}")]
async fn get_picture(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    path: Resource,
    query: web::Query<Slot>,
) -> Result<HttpResponse, ApiError> {
    let key = authorize(&state, &claims, path, query, false).await?;
    read(&state, key).await
}

#[utoipa::path(put,path="/pictures/{kind}/{id}",tag="pictures",security(("bearer"=[])),
params(("kind"=PictureKind,Path),("id"=Uuid,Path),("slot"=Option<i16>,Query,description="Game slot, 0 through 9")),
request_body=PictureInput,
responses((status=204,description="Saved"),(status=400,description="Invalid input"),(status=401,description="Unauthorized"),(status=403,description="Forbidden"),(status=404,description="Not found")))]
#[put("/pictures/{kind}/{id}")]
async fn put_picture(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    path: Resource,
    query: web::Query<Slot>,
    input: web::Json<PictureInput>,
) -> Result<HttpResponse, ApiError> {
    let key = authorize(&state, &claims, path, query, true).await?;
    save(&state, key, Some(input.into_inner().decode().await?)).await
}

#[utoipa::path(delete,path="/pictures/{kind}/{id}",tag="pictures",security(("bearer"=[])),
params(("kind"=PictureKind,Path),("id"=Uuid,Path),("slot"=Option<i16>,Query,description="Game slot, 0 through 9")),

responses((status=204,description="Saved"),(status=400,description="Invalid input"),(status=401,description="Unauthorized"),(status=403,description="Forbidden"),(status=404,description="Not found")))]
#[delete("/pictures/{kind}/{id}")]
async fn delete_picture(
    state: web::Data<AppState>,
    claims: web::ReqData<Claims>,
    path: Resource,
    query: web::Query<Slot>,
) -> Result<HttpResponse, ApiError> {
    let key = authorize(&state, &claims, path, query, true).await?;
    save(&state, key, None).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::DynamicImage;

    fn sample(format: ImageFormat, width: u32) -> Vec<u8> {
        let mut bytes = Cursor::new(Vec::new());
        DynamicImage::new_rgb8(width, 2)
            .write_to(&mut bytes, format)
            .unwrap();
        bytes.into_inner()
    }

    #[test]
    fn supported_files_are_validated_without_reencoding() {
        for format in [ImageFormat::Png, ImageFormat::Jpeg, ImageFormat::WebP] {
            let bytes = sample(format, 10);
            assert_eq!(validate_image(&data_url(format, &bytes)).unwrap(), bytes);
        }
        for bytes in PRESETS {
            assert_eq!(
                validate_image(&data_url(ImageFormat::Png, bytes)).unwrap(),
                bytes
            );
        }
    }

    #[test]
    fn invalid_format_dimensions_and_size_are_rejected() {
        let bytes = sample(ImageFormat::Png, 2);
        assert!(validate_image(&data_url(ImageFormat::Jpeg, &bytes)).is_err());
        assert!(validate_image(&data_url(ImageFormat::Png, &bytes[..16])).is_err());
        let wide = sample(ImageFormat::Png, MAX_SIDE + 1);
        assert!(validate_image(&data_url(ImageFormat::Png, &wide)).is_err());
        let mut oversized = bytes;
        oversized.resize(MAX_BYTES + 1, 0);
        assert!(validate_image(&data_url(ImageFormat::Png, &oversized)).is_err());
    }
}
