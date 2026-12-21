//! A loopback-only Actix server shared by unit and integration tests.
use actix_web::dev::{Server, ServerHandle};
use std::net::SocketAddr;

pub struct TestServer {
    pub addr: SocketAddr,
    handle: ServerHandle,
}

impl TestServer {
    pub fn spawn(addr: SocketAddr, server: Server) -> Self {
        let handle = server.handle();
        actix_web::rt::spawn(server);
        Self { addr, handle }
    }
}

impl Drop for TestServer {
    fn drop(&mut self) {
        // stop sends the command immediately. The future only waits for completion.
        drop(self.handle.stop(false));
    }
}

// Let Actix infer the service and response body types for each application.
macro_rules! start {
    ($factory:expr) => {{
        let server = actix_web::HttpServer::new($factory)
            .disable_signals()
            .workers(1)
            .bind(("127.0.0.1", 0))
            .unwrap();
        test_server::TestServer::spawn(server.addrs()[0], server.run())
    }};
}
pub(crate) use start;
