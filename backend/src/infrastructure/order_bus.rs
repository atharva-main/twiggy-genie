//! In-memory broadcast bus pushing live order status transitions to SSE subscribers (G3).

use tokio::sync::broadcast;

use crate::domain::order::OrderPushEvent;

const BUS_CAPACITY: usize = 256;

#[derive(Clone)]
pub struct OrderEventBus {
    sender: broadcast::Sender<OrderPushEvent>,
}

impl Default for OrderEventBus {
    fn default() -> Self {
        Self::new()
    }
}

impl OrderEventBus {
    pub fn new() -> Self {
        let (sender, _) = broadcast::channel(BUS_CAPACITY);
        Self { sender }
    }

    /// Publishes an order transition; silently ignored when no SSE listeners are attached.
    pub fn publish(&self, event: OrderPushEvent) {
        let _ = self.sender.send(event);
    }

    pub fn subscribe(&self) -> broadcast::Receiver<OrderPushEvent> {
        self.sender.subscribe()
    }
}
