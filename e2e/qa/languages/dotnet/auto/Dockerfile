FROM mcr.microsoft.com/dotnet/sdk:9.0 AS build
WORKDIR /src
COPY qa.csproj .
RUN dotnet restore
COPY Program.cs .
RUN dotnet publish -c Release -o /app --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:9.0
RUN apt-get update && apt-get install -y --no-install-recommends curl unzip ca-certificates && rm -rf /var/lib/apt/lists/*
ENV OTEL_DOTNET_AUTO_HOME=/otel-dotnet-auto
RUN curl -sSfL https://github.com/open-telemetry/opentelemetry-dotnet-instrumentation/releases/download/v1.19.0/otel-dotnet-auto-install.sh -o /tmp/install.sh \
 && SKIP_RELEASE_VERIFICATION=true OTEL_DOTNET_AUTO_HOME=/otel-dotnet-auto OTEL_DOTNET_AUTO_VERSION=v1.19.0 sh /tmp/install.sh && rm /tmp/install.sh
WORKDIR /app
COPY --from=build /app .
# Sem RECORD_EXCEPTION o span SERVER só leva status de erro (sem exceção, sem stack).
ENV OTEL_DOTNET_AUTO_TRACES_ASPNETCORE_RECORD_EXCEPTION=true OTEL_DOTNET_AUTO_LOGS_INCLUDE_FORMATTED_MESSAGE=true OTEL_TRACES_EXPORTER=otlp OTEL_METRICS_EXPORTER=otlp OTEL_LOGS_EXPORTER=otlp
ENTRYPOINT ["/bin/bash", "-c", ". /otel-dotnet-auto/instrument.sh && exec dotnet qa.dll"]
