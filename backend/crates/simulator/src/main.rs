//! Point d'entrée du simulateur : voir [`simulator::USAGE`].

use simulator::actors::PgBootstrap;
use simulator::{Options, run};
use std::process::ExitCode;

#[tokio::main]
async fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.iter().any(|a| a == "--help" || a == "-h") {
        print!("{}", simulator::USAGE);
        return ExitCode::SUCCESS;
    }
    let outcome = async {
        let options = Options::parse(&args, |name| std::env::var(name).ok())?;
        let url = options.database_url.clone().ok_or_else(|| {
            simulator::client::SimError(
                "--database-url (ou DATABASE_URL) manque : les comptes sont créés en base".into(),
            )
        })?;
        let bootstrap = PgBootstrap::connect(&url).await?;
        // Rejeux start.gg : le jeton reste dans l'environnement, jamais dans les options.
        let startgg = match std::env::var("STARTGG_TOKEN") {
            Ok(token) if !options.startgg.is_empty() && !token.trim().is_empty() => {
                let policy = connectors::ResiliencePolicy::default();
                let limiter = connectors::RateLimiter::shared(
                    "simulator:startgg",
                    policy.rate_limit,
                    policy.rate_window,
                );
                Some(
                    connectors::startgg::StartGgConnector::with_token(token.trim(), limiter)
                        .map_err(|err| simulator::client::SimError(err.to_string()))?,
                )
            }
            _ => None,
        };
        let source = startgg
            .as_ref()
            .map(|c| c as &dyn connectors::TournamentConnector);
        let report = run(&options, &bootstrap, source).await?;
        let text = report.markdown();
        if let Some(path) = &options.report {
            std::fs::write(path, &text)
                .map_err(|err| simulator::client::SimError(format!("{}: {err}", path.display())))?;
        }
        print!("{text}");
        let failures = report.failures();
        Ok::<_, simulator::client::SimError>(failures)
    }
    .await;
    match outcome {
        Ok(failures) if failures.is_empty() => ExitCode::SUCCESS,
        Ok(failures) => {
            for failure in failures {
                eprintln!("échec : {failure}");
            }
            ExitCode::FAILURE
        }
        Err(err) => {
            eprintln!("simulator : {err}");
            ExitCode::FAILURE
        }
    }
}
