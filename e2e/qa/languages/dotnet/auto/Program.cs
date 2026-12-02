// ASP.NET Core minimal API sem nenhum pacote OpenTelemetry: tudo vem da
// OpenTelemetry .NET Automatic Instrumentation (profiler CLR + startup hook).
using StackExchange.Redis;

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.UseUrls("http://0.0.0.0:8080");
var app = builder.Build();
var http = new HttpClient();
var redis = await ConnectionMultiplexer.ConnectAsync("qa-langs-redis:6379");
var log = app.Logger;

app.MapGet("/work", async (string? i) =>
{
    await http.GetStringAsync("http://qa-langs-downstream/");
    await redis.GetDatabase().StringIncrementAsync("qa:dotnet:auto");
    log.LogInformation("qa-work ok i={I}", i);
    return Results.Ok(new { ok = true });
});
app.MapGet("/error", (string? i) =>
{
    log.LogError("qa-work failed i={I}", i);
    throw new InvalidOperationException($"qa boom dotnet i={i}");
});
app.Run();
