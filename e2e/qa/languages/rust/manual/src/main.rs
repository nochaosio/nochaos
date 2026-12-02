// Rust não tem agente zero-code: instrumentação MANUAL com o SDK
// (opentelemetry 0.33). Span SERVER com o contexto W3C extraído, span CLIENT
// com o contexto injetado no reqwest, métricas manuais e logs `tracing` ->
// OTLP pela ponte opentelemetry-appender-tracing (o SDK de logs copia o
// trace_id/span_id do Context ativo).
use std::{collections::HashMap, time::Instant};

use axum::{extract::Query, http::{HeaderMap, StatusCode, Uri}, routing::get, Router};
use opentelemetry::{
    context::FutureExt,
    global,
    trace::{SpanKind, Status, TraceContextExt, Tracer},
    Context, KeyValue,
};
use opentelemetry_appender_tracing::layer::OpenTelemetryTracingBridge;
use opentelemetry_http::{HeaderExtractor, HeaderInjector};
use opentelemetry_otlp::{LogExporter, MetricExporter, SpanExporter};
use opentelemetry_sdk::{logs::SdkLoggerProvider, metrics::SdkMeterProvider, propagation::TraceContextPropagator, trace::SdkTracerProvider, Resource};
use tracing_subscriber::{prelude::*, EnvFilter};

async fn handle(uri: Uri, headers: HeaderMap, Query(q): Query<HashMap<String, String>>) -> (StatusCode, String) {
    let t0 = Instant::now();
    let path = uri.path().to_string();
    let i = q.get("i").cloned().unwrap_or_default();
    let tracer = global::tracer("qa.rust");
    let parent = global::get_text_map_propagator(|p| p.extract(&HeaderExtractor(&headers)));
    let span = tracer
        .span_builder(format!("GET {path}"))
        .with_kind(SpanKind::Server)
        .with_attributes(vec![
            KeyValue::new("http.request.method", "GET"),
            KeyValue::new("http.route", path.clone()),
            KeyValue::new("url.path", path.clone()),
        ])
        .start_with_context(&tracer, &parent);
    let cx = parent.with_span(span);

    let p2 = path.clone();
    let code = async move {
        match p2.as_str() {
            "/work" => {
                let tracer = global::tracer("qa.rust");
                let cspan = tracer
                    .span_builder("GET")
                    .with_kind(SpanKind::Client)
                    .with_attributes(vec![
                        KeyValue::new("http.request.method", "GET"),
                        KeyValue::new("server.address", "qa-langs-downstream"),
                        KeyValue::new("url.full", "http://qa-langs-downstream/"),
                    ])
                    .start(&tracer);
                let ccx = Context::current_with_span(cspan);
                let mut hm = reqwest::header::HeaderMap::new();
                global::get_text_map_propagator(|p| p.inject_context(&ccx, &mut HeaderInjector(&mut hm)));
                let r = reqwest::Client::new().get("http://qa-langs-downstream/").headers(hm).send().await;
                if let Ok(r) = r {
                    ccx.span().set_attribute(KeyValue::new("http.response.status_code", r.status().as_u16() as i64));
                }
                ccx.span().end();
                tracing::info!("qa-work ok i={i}");
                StatusCode::OK
            }
            "/error" => {
                tracing::error!("qa-work failed i={i}");
                let err = std::io::Error::other(format!("qa boom rust i={i}"));
                let cx = Context::current();
                let span = cx.span();
                span.record_error(&err);
                span.set_status(Status::error(err.to_string()));
                StatusCode::INTERNAL_SERVER_ERROR
            }
            _ => StatusCode::NOT_FOUND,
        }
    }
    .with_context(cx.clone())
    .await;

    let meter = global::meter("qa.rust");
    meter.u64_counter("qa.requests").build().add(1, &[KeyValue::new("http.route", path.clone()), KeyValue::new("http.response.status_code", code.as_u16() as i64)]);
    meter.f64_histogram("qa.request.duration").with_unit("ms").build().record(t0.elapsed().as_secs_f64() * 1000.0, &[KeyValue::new("http.route", path)]);
    let span = cx.span();
    span.set_attribute(KeyValue::new("http.response.status_code", code.as_u16() as i64));
    span.end();
    (code, if code == StatusCode::OK { "ok".into() } else { "error".into() })
}

#[tokio::main]
async fn main() {
    let res = Resource::builder().build(); // OTEL_SERVICE_NAME, OTEL_RESOURCE_ATTRIBUTES
    global::set_text_map_propagator(TraceContextPropagator::new());
    let tp = SdkTracerProvider::builder()
        .with_batch_exporter(SpanExporter::builder().with_http().build().expect("span exporter"))
        .with_resource(res.clone())
        .build();
    global::set_tracer_provider(tp.clone());
    let mp = SdkMeterProvider::builder()
        .with_periodic_exporter(MetricExporter::builder().with_http().build().expect("metric exporter"))
        .with_resource(res.clone())
        .build();
    global::set_meter_provider(mp.clone());
    let lp = SdkLoggerProvider::builder()
        .with_batch_exporter(LogExporter::builder().with_http().build().expect("log exporter"))
        .with_resource(res)
        .build();
    let filter = || EnvFilter::new("info,hyper=off,hyper_util=off,reqwest=off,h2=off,opentelemetry=off,opentelemetry_sdk=off,opentelemetry_otlp=off");
    tracing_subscriber::registry()
        .with(OpenTelemetryTracingBridge::new(&lp).with_filter(filter()))
        .with(tracing_subscriber::fmt::layer().with_filter(filter()))
        .init();

    let app = Router::new().route("/work", get(handle)).route("/error", get(handle));
    let listener = tokio::net::TcpListener::bind("0.0.0.0:8080").await.unwrap();
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).unwrap();
            term.recv().await;
        })
        .await
        .unwrap();
    let _ = tp.shutdown();
    let _ = mp.shutdown();
    let _ = lp.shutdown();
}
