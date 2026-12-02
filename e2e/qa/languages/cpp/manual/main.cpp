// C++ não tem auto-instrumentação: SDK opentelemetry-cpp (pacote Debian
// trixie, 1.19) com spans SERVER/CLIENT, propagação W3C manual, métricas e
// logs OTLP/HTTP. Servidor e cliente HTTP: cpp-httplib.
#include <httplib.h>

#include <atomic>
#include <chrono>
#include <csignal>
#include <stdexcept>
#include <string>

#include "opentelemetry/context/propagation/global_propagator.h"
#include "opentelemetry/context/propagation/text_map_propagator.h"
#include "opentelemetry/exporters/otlp/otlp_http_exporter_factory.h"
#include "opentelemetry/exporters/otlp/otlp_http_exporter_options.h"
#include "opentelemetry/exporters/otlp/otlp_http_log_record_exporter_factory.h"
#include "opentelemetry/exporters/otlp/otlp_http_log_record_exporter_options.h"
#include "opentelemetry/exporters/otlp/otlp_http_metric_exporter_factory.h"
#include "opentelemetry/exporters/otlp/otlp_http_metric_exporter_options.h"
#include "opentelemetry/logs/provider.h"
#include "opentelemetry/metrics/provider.h"
#include "opentelemetry/sdk/logs/batch_log_record_processor_factory.h"
#include "opentelemetry/sdk/logs/batch_log_record_processor_options.h"
#include "opentelemetry/sdk/logs/logger_provider.h"
#include "opentelemetry/sdk/logs/logger_provider_factory.h"
#include "opentelemetry/sdk/metrics/export/periodic_exporting_metric_reader_factory.h"
#include "opentelemetry/sdk/metrics/export/periodic_exporting_metric_reader_options.h"
#include "opentelemetry/sdk/metrics/meter_provider.h"
#include "opentelemetry/sdk/metrics/meter_provider_factory.h"
#include "opentelemetry/sdk/resource/resource.h"
#include "opentelemetry/sdk/trace/batch_span_processor_factory.h"
#include "opentelemetry/sdk/trace/batch_span_processor_options.h"
#include "opentelemetry/sdk/trace/tracer_provider.h"
#include "opentelemetry/sdk/trace/tracer_provider_factory.h"
#include "opentelemetry/trace/propagation/http_trace_context.h"
#include "opentelemetry/trace/provider.h"

namespace nostd = opentelemetry::nostd;
namespace trace_api = opentelemetry::trace;
namespace trace_sdk = opentelemetry::sdk::trace;
namespace logs_api = opentelemetry::logs;
namespace logs_sdk = opentelemetry::sdk::logs;
namespace metrics_api = opentelemetry::metrics;
namespace metrics_sdk = opentelemetry::sdk::metrics;
namespace otlp = opentelemetry::exporter::otlp;
namespace prop = opentelemetry::context::propagation;

struct ReqCarrier : prop::TextMapCarrier {
  const httplib::Request &r;
  explicit ReqCarrier(const httplib::Request &r) : r(r) {}
  nostd::string_view Get(nostd::string_view k) const noexcept override {
    auto it = r.headers.find(std::string(k));
    if (it == r.headers.end()) return "";
    return it->second;
  }
  void Set(nostd::string_view, nostd::string_view) noexcept override {}
};
struct HdrCarrier : prop::TextMapCarrier {
  httplib::Headers h;
  nostd::string_view Get(nostd::string_view) const noexcept override { return ""; }
  void Set(nostd::string_view k, nostd::string_view v) noexcept override { h.emplace(std::string(k), std::string(v)); }
};

static httplib::Server *g_srv = nullptr;

int main() {
  auto res = opentelemetry::sdk::resource::Resource::Create({});  // OTEL_SERVICE_NAME + OTEL_RESOURCE_ATTRIBUTES

  trace_sdk::BatchSpanProcessorOptions bo;
  bo.schedule_delay_millis = std::chrono::milliseconds(500);
  std::shared_ptr<trace_sdk::TracerProvider> tp = trace_sdk::TracerProviderFactory::Create(
      trace_sdk::BatchSpanProcessorFactory::Create(otlp::OtlpHttpExporterFactory::Create(otlp::OtlpHttpExporterOptions()), bo), res);
  trace_api::Provider::SetTracerProvider(nostd::shared_ptr<trace_api::TracerProvider>(std::static_pointer_cast<trace_api::TracerProvider>(tp)));
  prop::GlobalTextMapPropagator::SetGlobalPropagator(nostd::shared_ptr<prop::TextMapPropagator>(new trace_api::propagation::HttpTraceContext()));

  logs_sdk::BatchLogRecordProcessorOptions lo;
  lo.schedule_delay_millis = std::chrono::milliseconds(500);
  std::shared_ptr<logs_sdk::LoggerProvider> lp = logs_sdk::LoggerProviderFactory::Create(
      logs_sdk::BatchLogRecordProcessorFactory::Create(otlp::OtlpHttpLogRecordExporterFactory::Create(otlp::OtlpHttpLogRecordExporterOptions()), lo), res);
  logs_api::Provider::SetLoggerProvider(nostd::shared_ptr<logs_api::LoggerProvider>(std::static_pointer_cast<logs_api::LoggerProvider>(lp)));

  metrics_sdk::PeriodicExportingMetricReaderOptions mo;
  mo.export_interval_millis = std::chrono::milliseconds(5000);
  mo.export_timeout_millis = std::chrono::milliseconds(4000);
  std::shared_ptr<metrics_sdk::MeterProvider> mp(metrics_sdk::MeterProviderFactory::Create(std::unique_ptr<metrics_sdk::ViewRegistry>(new metrics_sdk::ViewRegistry()), res).release());
  mp->AddMetricReader(metrics_sdk::PeriodicExportingMetricReaderFactory::Create(otlp::OtlpHttpMetricExporterFactory::Create(otlp::OtlpHttpMetricExporterOptions()), mo));
  metrics_api::Provider::SetMeterProvider(nostd::shared_ptr<metrics_api::MeterProvider>(std::static_pointer_cast<metrics_api::MeterProvider>(mp)));

  auto tracer = trace_api::Provider::GetTracerProvider()->GetTracer("qa.cpp");
  auto logger = logs_api::Provider::GetLoggerProvider()->GetLogger("qa.cpp");
  auto counter = metrics_api::Provider::GetMeterProvider()->GetMeter("qa.cpp")->CreateUInt64Counter("qa.requests");
  auto propagator = prop::GlobalTextMapPropagator::GetGlobalPropagator();

  httplib::Server srv;
  g_srv = &srv;
  auto handler = [&](const httplib::Request &req, httplib::Response &rsp) {
    ReqCarrier carrier(req);
    auto cur = opentelemetry::context::RuntimeContext::GetCurrent();
    auto parent = propagator->Extract(carrier, cur);
    trace_api::StartSpanOptions so;
    so.kind = trace_api::SpanKind::kServer;
    so.parent = trace_api::GetSpan(parent)->GetContext();
    auto span = tracer->StartSpan("GET " + req.path, {{"http.request.method", "GET"}, {"http.route", req.path}, {"url.path", req.path}}, so);
    auto scope = tracer->WithActiveSpan(span);
    std::string i = req.has_param("i") ? req.get_param_value("i") : "0";
    int code = 200;
    if (req.path == "/work") {
      trace_api::StartSpanOptions co;
      co.kind = trace_api::SpanKind::kClient;
      auto cspan = tracer->StartSpan("GET", {{"http.request.method", "GET"}, {"server.address", "qa-langs-downstream"}, {"url.full", "http://qa-langs-downstream/"}}, co);
      {
        auto cscope = tracer->WithActiveSpan(cspan);
        HdrCarrier hc;
        propagator->Inject(hc, opentelemetry::context::RuntimeContext::GetCurrent());
        httplib::Client cli("qa-langs-downstream", 80);
        auto r = cli.Get("/", hc.h);
        if (r) cspan->SetAttribute("http.response.status_code", r->status);
      }
      cspan->End();
      logger->Info("qa-work ok i=" + i);
    } else {
      logger->Error("qa-work failed i=" + i);
      std::string msg = "qa boom cpp i=" + i;
      span->AddEvent("exception", {{"exception.type", "std::runtime_error"}, {"exception.message", msg}});
      span->SetStatus(trace_api::StatusCode::kError, msg);
      code = 500;
    }
    span->SetAttribute("http.response.status_code", code);
    counter->Add(1, {{"http.route", req.path}});
    rsp.status = code;
    rsp.set_content(code == 200 ? "ok" : "error", "text/plain");
    span->End();
  };
  srv.Get("/work", handler);
  srv.Get("/error", handler);
  std::signal(SIGTERM, [](int) { if (g_srv) g_srv->stop(); });
  srv.listen("0.0.0.0", 8080);
  tp->ForceFlush();
  lp->ForceFlush();
  mp->ForceFlush();
  tp->Shutdown();
  lp->Shutdown();
  mp->Shutdown();
  return 0;
}
