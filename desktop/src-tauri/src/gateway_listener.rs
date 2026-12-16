use crate::{atomic_write_with_rollback, get_config_path, ConfigData};
use serde::Serialize;
use std::{net::SocketAddr, path::PathBuf};
use tokio::sync::{oneshot, Mutex};
use warp::{filters::BoxedFilter, http::Response};

pub(super) type Route = BoxedFilter<(Response<warp::hyper::Body>,)>;

struct Server {
    stop: oneshot::Sender<()>,
    task: tokio::task::JoinHandle<()>,
}

pub struct GatewayListener {
    route: Route,
    address: SocketAddr,
    preference: PathBuf,
    enabled: bool,
    server: Option<Server>,
    error: Option<&'static str>,
}

#[derive(Serialize)]
pub struct Status {
    enabled: bool,
    running: bool,
    error: Option<&'static str>,
}

pub fn configured(config: &ConfigData) -> bool {
    config
        .channels
        .iter()
        .any(|channel| channel.status == "ACTIVE" && !channel.base_url.trim().is_empty())
        || config.agents.iter().any(|agent| {
            agent.is_enabled
                && !agent.base_url.trim().is_empty()
                && (agent.provider != "Default"
                    || !agent.api_key.is_empty()
                    || agent.base_url != "https://api.openai.com/v1")
        })
        || config
            .agent_strategies
            .iter()
            .any(|strategy| strategy.entries.iter().any(|entry| entry.enabled))
}

impl GatewayListener {
    pub fn initialize(route: Route, legacy_enabled: bool) -> Mutex<Self> {
        Mutex::new(Self::load(
            route,
            ([127, 0, 0, 1], 18080).into(),
            get_config_path().with_file_name("gateway_enabled.json"),
            legacy_enabled,
        ))
    }

    fn load(route: Route, address: SocketAddr, preference: PathBuf, legacy_enabled: bool) -> Self {
        let mut listener = Self {
            route,
            address,
            preference,
            server: None,
            enabled: false,
            error: None,
        };
        // Persist the migration decision once. Adding a provider later must not opt users in.
        match std::fs::read(&listener.preference) {
            Ok(bytes) => match serde_json::from_slice::<bool>(&bytes) {
                Ok(enabled) => listener.enabled = enabled,
                Err(_) => listener.error = Some("preference"),
            },
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                listener.enabled = legacy_enabled;
                if listener.save(legacy_enabled).is_err() {
                    listener.error = Some("preference");
                }
            }
            Err(_) => listener.error = Some("preference"),
        }
        if listener.enabled {
            match listener.bind() {
                Ok(server) => listener.server = Some(server),
                Err(_) => listener.error = Some("bind"),
            }
        }
        listener
    }

    fn save(&self, enabled: bool) -> Result<(), String> {
        atomic_write_with_rollback(&self.preference, enabled.to_string().as_bytes(), None)
    }

    fn bind(&self) -> Result<Server, warp::Error> {
        let (stop, stopped) = oneshot::channel();
        let (_, future) = warp::serve(self.route.clone()).try_bind_with_graceful_shutdown(
            self.address,
            async {
                let _ = stopped.await;
            },
        )?;
        Ok(Server {
            stop,
            task: tokio::spawn(future),
        })
    }

    fn status(&self) -> Status {
        let running = self
            .server
            .as_ref()
            .is_some_and(|server| !server.task.is_finished());
        Status {
            enabled: self.enabled,
            running,
            error: self
                .error
                .or_else(|| (self.enabled && !running).then_some("bind")),
        }
    }

    async fn set_enabled(&mut self, enabled: bool) -> Status {
        self.error = None;
        let new_server = if enabled && !self.status().running {
            match self.bind() {
                Ok(server) => Some(server),
                Err(_) => {
                    self.error = Some("bind");
                    return self.status();
                }
            }
        } else {
            None
        };
        if self.save(enabled).is_err() {
            self.error = Some("preference");
            return self.status();
        }
        self.enabled = enabled;
        if let Some(server) = new_server {
            self.server = Some(server);
        } else if !enabled {
            if let Some(mut server) = self.server.take() {
                let _ = server.stop.send(());
                // Wait for the port to be released, without blocking the UI on long requests.
                let _ =
                    tokio::time::timeout(std::time::Duration::from_secs(1), &mut server.task).await;
            }
        }
        self.status()
    }
}

#[tauri::command]
pub async fn get_gateway_status(
    state: tauri::State<'_, Mutex<GatewayListener>>,
) -> Result<Status, ()> {
    Ok(state.lock().await.status())
}

#[tauri::command]
pub async fn set_gateway_enabled(
    state: tauri::State<'_, Mutex<GatewayListener>>,
    enabled: bool,
) -> Result<Status, ()> {
    Ok(state.lock().await.set_enabled(enabled).await)
}

#[cfg(test)]
mod tests {
    use super::*;
    use warp::Filter;

    fn route() -> Route {
        warp::path("test")
            .map(|| Response::new("ok".into()))
            .boxed()
    }

    #[test]
    fn migration_ignores_placeholder_and_retains_configured_routes() {
        let mut config = crate::default_config();
        assert!(!configured(&config));
        config.agents[0].base_url = "http://localhost:8081/v1".into();
        assert!(configured(&config));
        config.agents.clear();
        config.channels[0].base_url = "http://localhost:8082/v1".into();
        assert!(configured(&config));
    }

    #[tokio::test]
    async fn listener_is_opt_in_persistent_and_recovers_after_port_conflict() {
        let path =
            std::env::temp_dir().join(format!("tokentier-listener-{}.json", std::process::id()));
        let occupied = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = occupied.local_addr().unwrap();
        let mut gateway = GatewayListener::load(route(), address, path.clone(), false);
        assert!(!gateway.status().enabled);
        assert_eq!(gateway.status().error, None);
        assert_eq!(gateway.set_enabled(true).await.error, Some("bind"));
        assert!(!gateway.status().enabled);
        drop(occupied);
        assert!(gateway.set_enabled(true).await.running);
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        assert_eq!(
            client
                .get(format!("http://{address}/test"))
                .send()
                .await
                .unwrap()
                .text()
                .await
                .unwrap(),
            "ok"
        );
        let mut second = GatewayListener::load(route(), address, path.clone(), false);
        assert!(second.status().enabled);
        assert_eq!(second.status().error, Some("bind"));
        assert!(!gateway.set_enabled(false).await.running);
        assert!(second.set_enabled(true).await.running);
        assert!(!second.set_enabled(false).await.running);
        assert!(std::net::TcpListener::bind(address).is_ok());
        assert!(
            !GatewayListener::load(route(), address, path.clone(), true)
                .status()
                .enabled
        );
        std::fs::remove_file(path).unwrap();
    }
}
