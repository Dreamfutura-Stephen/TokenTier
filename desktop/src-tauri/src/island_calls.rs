//! Gateway activity is scoped to the dispatched route and the lifetime of its
//! response. Stored agent flags and links cannot tell us who is calling now.
use crate::{island_agent_id, island_short_name, Agent, ISLAND_ACTIVITY_SECS};
use serde::Serialize;
use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex},
};
use tokio::sync::Notify;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct GatewayCall {
    id: &'static str,
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    channel_id: Option<usize>,
    calling: bool,
}

type Route = (&'static str, String, Option<usize>);

#[derive(Default)]
struct Activity {
    pending: usize,
    last_success: u64,
}

#[derive(Default)]
pub(super) struct GatewayCalls {
    routes: Mutex<BTreeMap<Route, Activity>>,
    pub changed: Notify,
}

impl GatewayCalls {
    pub fn begin(self: &Arc<Self>, agent: &Agent, channel_id: Option<usize>) -> Option<InFlight> {
        let key = (
            island_agent_id(&agent.agent_type)?,
            island_short_name(agent),
            channel_id,
        );
        let mut routes = self.routes.lock().ok()?;
        let item = routes.entry(key.clone()).or_default();
        item.pending += 1;
        if item.pending == 1 {
            self.changed.notify_one();
        }
        Some(InFlight {
            calls: self.clone(),
            key,
            success: 0,
        })
    }

    pub fn snapshot(&self, now: u64) -> Vec<GatewayCall> {
        let Ok(mut routes) = self.routes.lock() else {
            return vec![];
        };
        routes.retain(|_, r| {
            r.pending > 0
                || ((1..=now).contains(&r.last_success)
                    && now - r.last_success <= ISLAND_ACTIVITY_SECS)
        });
        routes
            .iter()
            .map(|((id, name, channel_id), r)| GatewayCall {
                id,
                name: name.clone(),
                channel_id: *channel_id,
                calling: r.pending > 0,
            })
            .collect()
    }
}

// A guard is moved into the completion callback for a selected stream. A
// cancelled task, failed send or losing parallel route simply drops it.
pub(super) struct InFlight {
    calls: Arc<GatewayCalls>,
    key: Route,
    success: u64,
}

impl InFlight {
    pub fn succeeded(mut self, now: u64) {
        self.success = now;
    }
}

impl Drop for InFlight {
    fn drop(&mut self) {
        if let Ok(mut routes) = self.calls.routes.lock() {
            if let Some(item) = routes.get_mut(&self.key) {
                item.last_success = item.last_success.max(self.success);
                item.pending -= 1;
                if item.pending == 0 {
                    self.calls.changed.notify_one();
                }
            }
        }
    }
}
