FROM php:8.4-cli
RUN apt-get update && apt-get install -y --no-install-recommends git unzip libzip-dev && rm -rf /var/lib/apt/lists/* \
 && pecl install opentelemetry && docker-php-ext-enable opentelemetry
COPY --from=composer:2 /usr/bin/composer /usr/bin/composer
WORKDIR /app
RUN echo "{}" > composer.json && composer config --no-interaction allow-plugins.php-http/discovery true \
 && composer config --no-interaction allow-plugins.tbachert/spi true \
 && composer require --no-interaction --no-progress \
      slim/slim slim/psr7 guzzlehttp/guzzle monolog/monolog \
      open-telemetry/sdk open-telemetry/exporter-otlp \
      open-telemetry/opentelemetry-auto-slim open-telemetry/opentelemetry-auto-guzzle \
      open-telemetry/opentelemetry-logger-monolog \
 && composer show | grep -E "open-telemetry|slim/slim" > /app/versions.txt && php -r 'echo "ext-opentelemetry ".phpversion("opentelemetry")."\n";' >> /app/versions.txt
COPY index.php .
ENV OTEL_PHP_AUTOLOAD_ENABLED=true OTEL_TRACES_EXPORTER=otlp OTEL_METRICS_EXPORTER=otlp OTEL_LOGS_EXPORTER=otlp OTEL_PROPAGATORS=baggage,tracecontext
CMD ["php", "-S", "0.0.0.0:8080", "index.php"]
