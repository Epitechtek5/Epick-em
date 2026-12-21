//! Simulateur de tournois et de spectateurs (ADR-004).
//!
//! Il joue des tournois complets par l'API publique, comme une application : un organisateur
//! fictif crée et arbitre, des joueurs fictifs s'inscrivent, des spectateurs fictifs
//! pronostiquent avant les échéances fixées côté serveur. Un même seed rejoue les mêmes choix.
//! Scénarios : `swiss`, `double-elim`, `ffa`, `teams` (un tournoi chacun), `quick` (FFA court), `demo`
//! (les trois formats, plus la ligue importée hors ligne si `--json-dir` est donné et un vrai
//! rejeu de tournois start.gg terminés si `--startgg` l'est), `load` (charge de pronostics
//! sur un match).

pub mod actors;
pub mod client;
pub mod imports;
pub mod load;
pub mod rng;
pub mod tournament;
pub mod world;

use actors::{Bootstrap, accounts, login_all, organizer};
use client::{Api, SimError, SimResult};
use rng::Rng;
use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tournament::Format;
use world::{Speed, World};

/// Scénarios proposés.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scenario {
    Swiss,
    DoubleElim,
    Ffa,
    Teams,
    Quick,
    Demo,
    Load,
}

impl Scenario {
    pub fn parse(text: &str) -> SimResult<Self> {
        Ok(match text {
            "swiss" => Scenario::Swiss,
            "double-elim" => Scenario::DoubleElim,
            "ffa" => Scenario::Ffa,
            "teams" => Scenario::Teams,
            "quick" => Scenario::Quick,
            "demo" => Scenario::Demo,
            "load" => Scenario::Load,
            other => {
                return Err(SimError(format!(
                    "scénario « {other} » : swiss, double-elim, ffa, teams, quick, demo ou load"
                )));
            }
        })
    }

    fn formats(self) -> &'static [Format] {
        match self {
            Scenario::Swiss => &[Format::Swiss],
            Scenario::DoubleElim => &[Format::DoubleElim],
            Scenario::Ffa | Scenario::Quick => &[Format::Ffa],
            Scenario::Teams => &[Format::Teams],
            Scenario::Demo => &[Format::Swiss, Format::DoubleElim, Format::Ffa],
            Scenario::Load => &[],
        }
    }
}

/// Options de la ligne de commande.
#[derive(Debug, Clone, PartialEq)]
pub struct Options {
    pub target: String,
    pub allow_remote: bool,
    pub database_url: Option<String>,
    pub scenario: Scenario,
    pub seed: u64,
    pub speed: Speed,
    pub tag: Option<String>,
    pub players: usize,
    pub spectators: usize,
    pub concurrency: usize,
    pub json_dir: Option<PathBuf>,
    /// Tournois start.gg terminés à rejouer : `URL` ou `URL#épreuve`.
    pub startgg: Vec<String>,
    pub report: Option<PathBuf>,
    pub settle_timeout: Duration,
}

pub const USAGE: &str = "\
simulator --scenario <swiss|double-elim|ffa|teams|quick|demo|load> [options]

  --target URL           API publique (défaut http://127.0.0.1:8080)
  --allow-remote         autorise une cible qui n'est pas sur cette machine
  --database-url URL     base d'api-public, pour créer les comptes (défaut DATABASE_URL)
  --seed N               graine des tirages (défaut 1)
  --speed realtime|xN    vitesse de jeu (défaut x60)
  --tag TEXTE            préfixe des comptes et des noms (défaut : unique par exécution)
  --players N            joueurs (défaut 8 ; quick 4 ; teams : 4 à 128, nombre pair)
  --spectators N         spectateurs (défaut 20 ; load 2000)
  --concurrency N        écritures simultanées au plus (défaut 64)
  --json-dir CHEMIN      EXTERNAL_JSON_DIR du serveur : ligue importée hors ligne
  --startgg URL[#ÉPREUVE] tournoi start.gg terminé à rejouer (répétable ; demande
                         --json-dir et STARTGG_TOKEN dans l'environnement du simulateur)
  --report CHEMIN        écrit le compte rendu en Markdown
  --settle-timeout S     attente maximale de la résolution, en secondes (défaut 60)
";

impl Options {
    /// Lit les arguments (sans le nom du programme) ; `env` fournit `DATABASE_URL`.
    pub fn parse(args: &[String], env: impl Fn(&str) -> Option<String>) -> SimResult<Self> {
        let mut options = Options {
            target: "http://127.0.0.1:8080".into(),
            allow_remote: false,
            database_url: env("DATABASE_URL"),
            scenario: Scenario::Quick,
            seed: 1,
            speed: Speed(60),
            tag: None,
            players: 0,
            spectators: 0,
            concurrency: 64,
            json_dir: None,
            startgg: Vec::new(),
            report: None,
            settle_timeout: Duration::from_secs(60),
        };
        let mut scenario = None;
        let mut iter = args.iter();
        while let Some(flag) = iter.next() {
            if flag == "--allow-remote" {
                options.allow_remote = true;
                continue;
            }
            let value = iter
                .next()
                .ok_or_else(|| SimError(format!("{flag} attend une valeur\n\n{USAGE}")))?
                .clone();
            let number = |what: &str| {
                value
                    .parse::<u64>()
                    .map_err(|_| SimError(format!("{what} : nombre attendu, « {value} » reçu")))
            };
            match flag.as_str() {
                "--target" => options.target = value.clone(),
                "--database-url" => options.database_url = Some(value.clone()),
                "--scenario" => scenario = Some(Scenario::parse(&value)?),
                "--seed" => options.seed = number("--seed")?,
                "--speed" => options.speed = Speed::parse(&value)?,
                "--tag" => options.tag = Some(value.clone()),
                "--players" => options.players = number("--players")? as usize,
                "--spectators" => options.spectators = number("--spectators")? as usize,
                "--concurrency" => options.concurrency = number("--concurrency")?.max(1) as usize,
                "--json-dir" => options.json_dir = Some(PathBuf::from(&value)),
                "--startgg" => options.startgg.push(value.clone()),
                "--report" => options.report = Some(PathBuf::from(&value)),
                "--settle-timeout" => {
                    options.settle_timeout = Duration::from_secs(number("--settle-timeout")?);
                }
                other => return Err(SimError(format!("option inconnue {other}\n\n{USAGE}"))),
            }
        }
        options.scenario =
            scenario.ok_or_else(|| SimError(format!("--scenario manque\n\n{USAGE}")))?;
        if options.players == 0 {
            options.players = if options.scenario == Scenario::Quick {
                4
            } else {
                8
            };
        }
        if options.spectators == 0 {
            options.spectators = if options.scenario == Scenario::Load {
                2000
            } else {
                20
            };
        }
        if !options.startgg.is_empty() && options.json_dir.is_none() {
            return Err(SimError("--startgg demande --json-dir".into()));
        }
        if options.players < 2 {
            return Err(SimError("--players : deux joueurs au moins".into()));
        }
        if options.scenario == Scenario::Teams {
            tournament::validate_team_count(options.players)?;
        }
        if !options.allow_remote && !is_local(&options.target) {
            return Err(SimError(format!(
                "{} n'est pas sur cette machine : ajoutez --allow-remote pour la viser",
                options.target
            )));
        }
        Ok(options)
    }
}

/// La cible est-elle sur cette machine ?
pub fn is_local(target: &str) -> bool {
    let host = reqwest::Url::parse(target)
        .ok()
        .and_then(|url| url.host_str().map(str::to_string));
    matches!(
        host.as_deref(),
        Some("localhost" | "127.0.0.1" | "[::1]" | "::1")
    )
}

/// Préfixe unique d'une exécution (`r` et l'heure en base 36).
pub fn default_tag(now: SystemTime) -> String {
    let mut secs = now.duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() % 36u64.pow(6);
    let mut digits = Vec::new();
    loop {
        digits.push(char::from_digit((secs % 36) as u32, 36).unwrap_or('0'));
        secs /= 36;
        if secs == 0 {
            break;
        }
    }
    digits.reverse();
    format!("r{}", digits.into_iter().collect::<String>())
}

/// Compte rendu d'une exécution.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Report {
    pub tournaments: Vec<tournament::TournamentSummary>,
    pub imports: Vec<imports::ImportSummary>,
    pub load: Option<load::LoadReport>,
}

impl Report {
    /// Tout ce qui fait échouer l'exécution : totaux faux, contrôles de la charge.
    pub fn failures(&self) -> Vec<String> {
        let mut failures: Vec<String> = self
            .tournaments
            .iter()
            .filter(|t| t.wrong_points > 0)
            .map(|t| format!("{} : {} totaux faux", t.name, t.wrong_points))
            .chain(
                self.imports
                    .iter()
                    .filter(|i| i.wrong_points > 0)
                    .map(|i| format!("{} : {} totaux faux", i.slug, i.wrong_points)),
            )
            .collect();
        if let Some(load) = &self.load {
            failures.extend(load.failures());
        }
        failures
    }

    pub fn markdown(&self) -> String {
        let mut out = String::new();
        for t in &self.tournaments {
            out.push_str(&format!(
                "## {}\n\n{} matchs en {} vagues, {} pronostics, {} écritures tardives refusées, \
                 {} totaux de spectateurs faux.\n\n",
                t.name, t.matches, t.waves, t.predictions, t.late_rejected, t.wrong_points
            ));
            if let Some((first, points)) = t.standings.first() {
                out.push_str(&format!("Vainqueur : {first} ({points} points).\n\n"));
            }
        }
        for i in &self.imports {
            out.push_str(&format!(
                "## Import {}\n\nSource : {}. {} matchs ouverts avant le verrouillage, {} \
                 pronostics, {} réponses Pick'em, {} totaux de spectateurs faux.\n\n",
                i.slug, i.source, i.open_matches, i.predictions, i.answers, i.wrong_points
            ));
        }
        let totals = tournament::totals(&self.tournaments);
        if !totals.is_empty() {
            let mut ranked: Vec<_> = totals.into_iter().collect();
            ranked.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
            out.push_str("## Meilleurs spectateurs\n\n");
            for (name, points) in ranked.iter().take(5) {
                out.push_str(&format!("- {name} : {points} points\n"));
            }
            out.push('\n');
        }
        if let Some(load) = &self.load {
            out.push_str("## Charge\n\n");
            out.push_str(&load.markdown());
        }
        out
    }
}

/// Joue le scénario des options ; les comptes passent par `bootstrap`, les rejeux lisent
/// `source` (start.gg).
pub async fn run(
    options: &Options,
    bootstrap: &impl Bootstrap,
    source: Option<&dyn connectors::TournamentConnector>,
) -> SimResult<Report> {
    if !options.startgg.is_empty() && source.is_none() {
        return Err(SimError(
            "--startgg : STARTGG_TOKEN manque dans l'environnement".into(),
        ));
    }
    let api = Api::new(&options.target)?;
    let tag = options
        .tag
        .clone()
        .unwrap_or_else(|| default_tag(SystemTime::now()));
    let rng = Rng::new(options.seed);
    let players = accounts(&tag, "p", options.players, &mut rng.fork("players"));
    let spectators = accounts(&tag, "s", options.spectators, &mut rng.fork("spectators"));
    let admin = organizer(&tag);
    if let Some(long) = players
        .iter()
        .chain(&spectators)
        .find(|a| a.username.len() > 32)
    {
        return Err(SimError(format!(
            "pseudo trop long ({}) : raccourcissez --tag",
            long.username
        )));
    }
    let all: Vec<_> = players.iter().chain(&spectators).cloned().collect();
    bootstrap.ensure(&all, &admin).await?;
    let concurrency = options.concurrency;
    let world = World {
        admin: actors::login(&api, &admin).await?,
        players: login_all(&api, &players, concurrency).await?,
        spectators: login_all(&api, &spectators, concurrency).await?,
        api,
        tag,
        rng: rng.fork("world"),
        speed: options.speed,
        concurrency,
        settle_timeout: options.settle_timeout,
    };
    let arena = tournament::arena(&world).await?;
    let mut report = Report::default();
    for format in options.scenario.formats() {
        report
            .tournaments
            .push(tournament::play(&world, &arena, *format).await?);
    }
    if options.scenario == Scenario::Demo
        && let Some(dir) = &options.json_dir
    {
        let league = imports::offline_league(&world.tag)?;
        report
            .imports
            .push(imports::play(&world, &arena, dir, &league).await?);
        for spec in &options.startgg {
            let Some(source) = source else { break };
            let staged = imports::replay(source, spec, &world.tag).await?;
            report
                .imports
                .push(imports::play(&world, &arena, dir, &staged).await?);
        }
    }
    if options.scenario == Scenario::Load {
        report.load = Some(load::run(&world, &arena).await?);
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn options_have_scenario_defaults_and_guard_the_target() {
        let quick = Options::parse(&args(&["--scenario", "quick"]), |_| None).unwrap();
        assert_eq!((quick.players, quick.spectators), (4, 20));
        assert_eq!(quick.speed, Speed(60));
        let load = Options::parse(
            &args(&[
                "--scenario",
                "load",
                "--seed",
                "9",
                "--json-dir",
                "/tmp/j",
                "--startgg",
                "a",
                "--startgg",
                "b#e",
            ]),
            |name| (name == "DATABASE_URL").then(|| "postgres://x".to_string()),
        )
        .unwrap();
        assert_eq!((load.players, load.spectators, load.seed), (8, 2000, 9));
        assert_eq!(load.startgg, ["a", "b#e"]);
        assert_eq!(load.database_url.as_deref(), Some("postgres://x"));
        let full = Options::parse(
            &args(&[
                "--scenario",
                "demo",
                "--target",
                "http://localhost:9",
                "--speed",
                "realtime",
                "--tag",
                "t",
                "--players",
                "6",
                "--spectators",
                "3",
                "--concurrency",
                "0",
                "--json-dir",
                "/tmp/j",
                "--startgg",
                "https://www.start.gg/tournament/x",
                "--report",
                "r.md",
                "--settle-timeout",
                "5",
                "--database-url",
                "postgres://y",
            ]),
            |_| None,
        )
        .unwrap();
        assert_eq!(full.concurrency, 1);
        assert_eq!(full.settle_timeout, Duration::from_secs(5));
        assert_eq!(full.scenario.formats().len(), 3);
        for bad in [
            &["--scenario", "chess"][..],
            &["--scenario", "teams", "--players", "2"],
            &["--scenario", "teams", "--players", "5"],
            &["--scenario", "teams", "--players", "130"],
            &["--seed", "x", "--scenario", "ffa"],
            &["--scenario"],
            &["--bogus", "1"],
            &[],
            &["--scenario", "ffa", "--players", "1"],
            &[
                "--scenario",
                "demo",
                "--startgg",
                "https://www.start.gg/tournament/x",
            ],
            &["--scenario", "ffa", "--target", "https://epickem.eu"],
        ] {
            assert!(Options::parse(&args(bad), |_| None).is_err(), "{bad:?}");
        }
        let remote = Options::parse(
            &args(&[
                "--scenario",
                "ffa",
                "--target",
                "https://epickem.eu",
                "--allow-remote",
            ]),
            |_| None,
        );
        assert!(remote.unwrap().allow_remote);
        assert!(is_local("http://[::1]:8080") && !is_local("not a url"));
        assert_eq!(Scenario::Load.formats(), &[] as &[Format]);
        for name in ["swiss", "double-elim", "ffa", "teams"] {
            assert!(Scenario::parse(name).is_ok());
        }
    }

    #[test]
    fn tags_are_short_and_time_based() {
        assert_eq!(default_tag(UNIX_EPOCH), "r0");
        let tag = default_tag(UNIX_EPOCH + Duration::from_secs(36 * 36 + 35));
        assert_eq!(tag, "r10z");
        assert!(default_tag(SystemTime::now()).len() <= 7);
    }
}
