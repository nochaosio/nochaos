# Sinatra; a única configuração OpenTelemetry é o bloco de boot com use_all
# (instrumentation-all: Rack, Sinatra, Net::HTTP, Redis, Logger).
require 'logger'
require 'net/http'
require 'redis'
require 'sinatra/base'
require 'opentelemetry/sdk'
require 'opentelemetry/exporter/otlp'
require 'opentelemetry-logs-sdk'
require 'opentelemetry/exporter/otlp_logs'
require 'opentelemetry-metrics-sdk'
require 'opentelemetry/exporter/otlp_metrics'
require 'opentelemetry/instrumentation/all'
require 'opentelemetry-instrumentation-logger' # não faz parte do instrumentation-all

OpenTelemetry::SDK.configure(&:use_all)
LOG = Logger.new($stdout)
REDIS = Redis.new(host: 'qa-langs-redis')

class App < Sinatra::Base
  set :bind, '0.0.0.0'
  set :port, 8080
  set :environment, :production
  set :host_authorization, { permitted_hosts: [] }
  set :show_exceptions, false
  set :raise_errors, false

  get '/work' do
    Net::HTTP.get(URI('http://qa-langs-downstream/'))
    REDIS.incr('qa:ruby:auto')
    LOG.info("qa-work ok i=#{params['i']}")
    '{"ok":true}'
  end

  get '/error' do
    LOG.error("qa-work failed i=#{params['i']}")
    raise "qa boom ruby i=#{params['i']}"
  end

  error do
    status 500
    'error'
  end
end
at_exit do
  OpenTelemetry.tracer_provider.shutdown
  OpenTelemetry.logger_provider.shutdown if OpenTelemetry.respond_to?(:logger_provider)
  OpenTelemetry.meter_provider.shutdown if OpenTelemetry.meter_provider.respond_to?(:shutdown)
end
App.run!
