# Flink session image with the OOP jobs jar (docs/architecture.md#stream-processing).
FROM maven:3.10-eclipse-temurin-21 AS build
WORKDIR /src
COPY pom.xml .
RUN mvn -q dependency:go-offline
COPY src src
RUN mvn -q package

FROM flink:2.2.1-java21
COPY --from=build /src/target/oop-stream.jar /opt/flink/usrlib/oop-stream.jar
COPY submit-jobs.sh /opt/flink/usrlib/submit-jobs.sh
# Already the base image's user (flink); stated so scanners see it. The
# COPY lines above keep root ownership, as before.
USER flink
