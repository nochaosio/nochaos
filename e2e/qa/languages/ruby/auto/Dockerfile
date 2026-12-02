FROM ruby:3.4-slim
RUN apt-get update && apt-get install -y --no-install-recommends build-essential && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY Gemfile .
RUN bundle install --jobs 4 && bundle list | grep -i -E "opentelemetry-(sdk|exporter|instrumentation-all|instrumentation-logger|logs|metrics)" > /app/versions.txt
COPY app.rb .
ENV OTEL_TRACES_EXPORTER=otlp OTEL_LOGS_EXPORTER=otlp OTEL_METRICS_EXPORTER=otlp
CMD ["bundle", "exec", "ruby", "app.rb"]
