//! Prometheus metrics registry and lightweight system/pool collector.

use std::sync::Arc;
use std::time::Duration;

use prometheus::{
    Encoder, Gauge, HistogramOpts, HistogramVec, IntCounter, IntCounterVec, IntGauge, Opts,
    Registry, TextEncoder,
};
use sqlx::PgPool;
use sysinfo::{Pid, ProcessesToUpdate, System};
use tokio::sync::watch;

/// Latency buckets tuned from 1 ms to 5 s for `histogram_quantile` (p50/p95/p99).
const HTTP_DURATION_BUCKETS: &[f64] = &[
    0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0,
];

const DB_DURATION_BUCKETS: &[f64] = &[
    0.0005, 0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5,
];

/// Shared Prometheus metrics bundle with no global static state.
pub struct Metrics {
    registry: Registry,
    pub http_requests_total: IntCounterVec,
    pub http_errors_total: IntCounterVec,
    pub http_requests_active: IntGauge,
    pub http_request_duration_seconds: HistogramVec,
    pub db_query_duration_seconds: HistogramVec,
    pub db_pool_size: IntGauge,
    pub db_pool_idle: IntGauge,
    pub db_pool_acquired: IntGauge,
    pub db_pool_max: IntGauge,
    pub process_cpu_usage_percent: Gauge,
    pub process_memory_rss_bytes: IntGauge,
    pub simulator_queue_depth: IntGauge,
    pub simulator_transitions_total: IntCounter,
}

impl Metrics {
    pub fn new(db_max_connections: u32) -> Result<Self, prometheus::Error> {
        let registry = Registry::new();

        let http_requests_total = IntCounterVec::new(
            Opts::new("twiggy_http_requests_total", "Total HTTP requests handled."),
            &["method", "route", "status"],
        )?;
        let http_errors_total = IntCounterVec::new(
            Opts::new(
                "twiggy_http_errors_total",
                "Total HTTP responses with 4xx or 5xx status codes.",
            ),
            &["method", "route", "status_class"],
        )?;
        let http_requests_active = IntGauge::new(
            "twiggy_http_requests_active",
            "Number of HTTP requests currently in flight.",
        )?;
        let http_request_duration_seconds = HistogramVec::new(
            HistogramOpts::new(
                "twiggy_http_request_duration_seconds",
                "HTTP request duration in seconds.",
            )
            .buckets(HTTP_DURATION_BUCKETS.to_vec()),
            &["method", "route"],
        )?;
        let db_query_duration_seconds = HistogramVec::new(
            HistogramOpts::new(
                "twiggy_db_query_duration_seconds",
                "Database repository operation duration in seconds.",
            )
            .buckets(DB_DURATION_BUCKETS.to_vec()),
            &["operation"],
        )?;
        let db_pool_size = IntGauge::new(
            "twiggy_db_pool_connections_size",
            "Current open connections in the PostgreSQL pool.",
        )?;
        let db_pool_idle = IntGauge::new(
            "twiggy_db_pool_connections_idle",
            "Idle connections in the PostgreSQL pool.",
        )?;
        let db_pool_acquired = IntGauge::new(
            "twiggy_db_pool_connections_acquired",
            "Currently acquired (in-use) connections in the PostgreSQL pool.",
        )?;
        let db_pool_max = IntGauge::new(
            "twiggy_db_pool_connections_max",
            "Configured maximum PostgreSQL pool connections.",
        )?;
        db_pool_max.set(i64::from(db_max_connections));

        let process_cpu_usage_percent = Gauge::new(
            "twiggy_process_cpu_usage_percent",
            "Current backend process CPU usage percentage.",
        )?;
        let process_memory_rss_bytes = IntGauge::new(
            "twiggy_process_memory_rss_bytes",
            "Current backend process resident set size (RSS) in bytes.",
        )?;
        let simulator_queue_depth = IntGauge::new(
            "twiggy_order_simulator_queue_depth",
            "Active orders currently due for simulator advancement.",
        )?;
        let simulator_transitions_total = IntCounter::new(
            "twiggy_order_simulator_transitions_total",
            "Total order lifecycle transitions performed by the simulator.",
        )?;

        registry.register(Box::new(http_requests_total.clone()))?;
        registry.register(Box::new(http_errors_total.clone()))?;
        registry.register(Box::new(http_requests_active.clone()))?;
        registry.register(Box::new(http_request_duration_seconds.clone()))?;
        registry.register(Box::new(db_query_duration_seconds.clone()))?;
        registry.register(Box::new(db_pool_size.clone()))?;
        registry.register(Box::new(db_pool_idle.clone()))?;
        registry.register(Box::new(db_pool_acquired.clone()))?;
        registry.register(Box::new(db_pool_max.clone()))?;
        registry.register(Box::new(process_cpu_usage_percent.clone()))?;
        registry.register(Box::new(process_memory_rss_bytes.clone()))?;
        registry.register(Box::new(simulator_queue_depth.clone()))?;
        registry.register(Box::new(simulator_transitions_total.clone()))?;

        Ok(Self {
            registry,
            http_requests_total,
            http_errors_total,
            http_requests_active,
            http_request_duration_seconds,
            db_query_duration_seconds,
            db_pool_size,
            db_pool_idle,
            db_pool_acquired,
            db_pool_max,
            process_cpu_usage_percent,
            process_memory_rss_bytes,
            simulator_queue_depth,
            simulator_transitions_total,
        })
    }

    pub fn observe_db(&self, operation: &str, elapsed: Duration) {
        self.db_query_duration_seconds
            .with_label_values(&[operation])
            .observe(elapsed.as_secs_f64());
    }

    pub fn refresh_pool_stats(&self, pool: &PgPool) {
        let size = i64::from(pool.size());
        let idle = i64::try_from(pool.num_idle()).unwrap_or(0);
        let acquired = (size - idle).max(0);
        self.db_pool_size.set(size);
        self.db_pool_idle.set(idle);
        self.db_pool_acquired.set(acquired);
    }

    pub fn render_prometheus(&self, pool: &PgPool) -> Result<String, prometheus::Error> {
        self.refresh_pool_stats(pool);
        let encoder = TextEncoder::new();
        let metric_families = self.registry.gather();
        let mut buffer = Vec::new();
        encoder.encode(&metric_families, &mut buffer)?;
        Ok(String::from_utf8_lossy(&buffer).into_owned())
    }
}

/// Periodically samples process CPU, RSS memory, and DB pool metrics until shutdown.
pub fn spawn_resource_sampler(
    metrics: Arc<Metrics>,
    pool: PgPool,
    mut shutdown: watch::Receiver<bool>,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let pid = Pid::from_u32(std::process::id());
        let mut system = System::new();
        let mut interval = tokio::time::interval(Duration::from_secs(5));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

        loop {
            tokio::select! {
                _ = interval.tick() => {
                    metrics.refresh_pool_stats(&pool);
                    let mut sys_owned = std::mem::take(&mut system);
                    let sample = tokio::task::spawn_blocking(move || {
                        sys_owned.refresh_processes(ProcessesToUpdate::Some(&[pid]), true);
                        let stats = sys_owned.process(pid).map(|p| (f64::from(p.cpu_usage()), p.memory()));
                        (sys_owned, stats)
                    })
                    .await;

                    if let Ok((sys_back, stats)) = sample {
                        system = sys_back;
                        if let Some((cpu, rss_bytes)) = stats {
                            metrics.process_cpu_usage_percent.set(cpu);
                            let rss = i64::try_from(rss_bytes).unwrap_or(i64::MAX);
                            metrics.process_memory_rss_bytes.set(rss);
                        }
                    }
                }
                changed = shutdown.changed() => {
                    if changed.is_err() || *shutdown.borrow() {
                        break;
                    }
                }
            }
        }
    })
}
