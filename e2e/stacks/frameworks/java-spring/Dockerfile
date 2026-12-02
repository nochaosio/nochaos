FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /src
COPY pom.xml .
RUN mvn -q -B dependency:go-offline
COPY src src
RUN mvn -q -B -DskipTests package && cp target/java-spring-1.0.0.jar /app.jar

FROM eclipse-temurin:21-jre
# Zero-code: the OpenTelemetry Java agent instruments Spring MVC, JDBC, Lettuce, MongoDB, RestClient and Logback.
ADD https://github.com/open-telemetry/opentelemetry-java-instrumentation/releases/download/v2.32.0/opentelemetry-javaagent.jar /otel/javaagent.jar
COPY --from=build /app.jar /app.jar
ENTRYPOINT ["java", "-javaagent:/otel/javaagent.jar", "-jar", "/app.jar"]
