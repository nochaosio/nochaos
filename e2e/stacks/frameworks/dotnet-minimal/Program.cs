// The common endpoint contract of the framework test apps (stacks/frameworks/README.md).
// OpenTelemetry .NET: ASP.NET Core, HttpClient and StackExchange.Redis instrumentation
// packages, Npgsql's own ActivitySource, the MongoDB diagnostics subscriber and the
// logging provider; everything leaves over OTLP/HTTP (endpoint and headers from the env).
using System.Diagnostics;
using System.Diagnostics.Metrics;
using MongoDB.Bson;
using MongoDB.Driver;
using MongoDB.Driver.Core.Extensions.DiagnosticSources;
using Npgsql;
using OpenTelemetry.Logs;
using OpenTelemetry.Metrics;
using OpenTelemetry.Trace;
using StackExchange.Redis;

const string Name = "tf-dotnet-minimal";
var builder = WebApplication.CreateBuilder(args);
builder.Logging.ClearProviders();
builder.Logging.AddOpenTelemetry(o => { o.IncludeScopes = true; o.IncludeFormattedMessage = true; o.AddOtlpExporter(); });
var redis = await ConnectionMultiplexer.ConnectAsync(Environment.GetEnvironmentVariable("REDIS_HOST") ?? "tf-redis");
builder.Services.AddOpenTelemetry()
    .WithTracing(t => t.AddAspNetCoreInstrumentation(o => o.RecordException = true).AddHttpClientInstrumentation()
        .AddRedisInstrumentation(redis).AddSource("Npgsql").AddSource("MongoDB.Driver.Core.Extensions.DiagnosticSources")
        .AddOtlpExporter())
    .WithMetrics(m => m.AddAspNetCoreInstrumentation().AddHttpClientInstrumentation().AddRuntimeInstrumentation().AddMeter(Name)
        .AddOtlpExporter());
var app = builder.Build();

var db = NpgsqlDataSource.Create(Environment.GetEnvironmentVariable("DATABASE_URL") ?? "Host=tf-postgres;Username=tf;Password=tf;Database=shop");
await using (var cmd = db.CreateCommand("CREATE TABLE IF NOT EXISTS visits (id SERIAL PRIMARY KEY, app TEXT NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT now())")) await cmd.ExecuteNonQueryAsync();
var mongoSettings = MongoClientSettings.FromConnectionString(Environment.GetEnvironmentVariable("MONGO_URL") ?? "mongodb://tf-mongo:27017");
mongoSettings.ClusterConfigurator = cb => cb.Subscribe(new DiagnosticsActivityEventSubscriber());
var visits = new MongoClient(mongoSettings).GetDatabase("shop").GetCollection<BsonDocument>("visits");
var meter = new Meter(Name);
var counter = meter.CreateCounter<long>("tf_custom_total");
long custom = 0;
var http = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };
var log = app.Logger;

async Task<string?> RedisHit() { var d = redis.GetDatabase(); await d.StringSetAsync($"tf:{Name}", "hit"); return await d.StringGetAsync($"tf:{Name}"); }
async Task<long> DbHit()
{
    await using (var ins = db.CreateCommand("INSERT INTO visits(app) VALUES ($1)")) { ins.Parameters.AddWithValue(Name); await ins.ExecuteNonQueryAsync(); }
    await using var sel = db.CreateCommand("SELECT count(*) FROM visits WHERE app = $1"); sel.Parameters.AddWithValue(Name);
    return (long)(await sel.ExecuteScalarAsync() ?? 0L);
}
async Task<long> MongoHit() { await visits.InsertOneAsync(new BsonDocument("app", Name)); return await visits.CountDocumentsAsync(new BsonDocument("app", Name)); }

app.MapGet("/ok", () => new { ok = true, app = Name });
app.MapGet("/redis", async () => new { value = await RedisHit() });
app.MapGet("/db", async () => new { count = await DbHit() });
app.MapGet("/mongo", async () => new { count = await MongoHit() });
app.MapGet("/all", async () => new { redis = await RedisHit(), db = await DbHit(), mongo = await MongoHit() });
app.MapGet("/error", () => { throw new InvalidOperationException("tf: injected failure"); });
app.MapGet("/slow", async (int ms = 500) => { await Task.Delay(ms); return new { slept_ms = ms }; });
app.MapGet("/log", (string level = "info", string msg = "tf log line") =>
{
    switch (level) { case "error": log.LogError("{Msg}", msg); break; case "warn": log.LogWarning("{Msg}", msg); break; default: level = "info"; log.LogInformation("{Msg}", msg); break; }
    return new { logged = level };
});
app.MapGet("/chain", async (string to) => new { downstream = (int)(await http.GetAsync(to)).StatusCode });
app.MapGet("/metric", (long n = 1) => { counter.Add(n); custom += n; return new { custom }; });
app.Run("http://0.0.0.0:8080");
