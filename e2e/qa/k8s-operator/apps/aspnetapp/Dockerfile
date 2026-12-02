# The official Microsoft sample (aspnetapp, .NET 10) copied into the
# aspnet:10.0 Debian image. Reason: the samples:aspnetapp-10.0 tag is "chiseled" (no
# libstdc++) and the native profiler of the .NET auto-instrumentation does not load
# ("CLR profiler was not correctly loaded"); the latest tag is .NET 11 RC on Alpine,
# which agent 1.17.0 does not support.
FROM mcr.microsoft.com/dotnet/samples:aspnetapp-10.0 AS sample
FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=sample /app /app
ENV ASPNETCORE_HTTP_PORTS=8080
ENTRYPOINT ["dotnet", "aspnetapp.dll"]
