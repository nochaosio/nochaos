<?php
// Slim 4 sem código de tracing: a extensão `opentelemetry` + os pacotes
// auto-slim e auto-guzzle criam os spans (OTEL_PHP_AUTOLOAD_ENABLED=true).
// Logs: Monolog com o handler OpenTelemetry (contexto do span ativo).
require __DIR__ . '/vendor/autoload.php';

use GuzzleHttp\Client;
use Monolog\Logger;
use Monolog\Handler\StreamHandler;
use OpenTelemetry\API\Globals;
use OpenTelemetry\Contrib\Logs\Monolog\Handler as OtelHandler;
use Psr\Http\Message\ResponseInterface as Response;
use Psr\Http\Message\ServerRequestInterface as Request;
use Psr\Log\LogLevel;
use Slim\Factory\AppFactory;

$log = new Logger('qa');
$log->pushHandler(new StreamHandler('php://stderr'));
$log->pushHandler(new OtelHandler(Globals::loggerProvider(), LogLevel::INFO));

$app = AppFactory::create();
$app->get('/work', function (Request $req, Response $res) use ($log) {
    $i = $req->getQueryParams()['i'] ?? '0';
    (new Client(['timeout' => 5]))->get('http://qa-langs-downstream/');
    $log->info("qa-work ok i=$i");
    $res->getBody()->write('{"ok":true}');
    return $res;
});
$app->get('/error', function (Request $req, Response $res) use ($log) {
    $i = $req->getQueryParams()['i'] ?? '0';
    $log->error("qa-work failed i=$i");
    throw new RuntimeException("qa boom php i=$i");
});
$app->addErrorMiddleware(false, false, false);
$app->run();
