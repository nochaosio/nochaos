FROM debian:trixie-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends g++ cmake make opentelemetry-cpp-dev libcurl4-openssl-dev libprotobuf-dev libabsl-dev libgrpc++-dev protobuf-compiler-grpc nlohmann-json3-dev && rm -rf /var/lib/apt/lists/*
WORKDIR /src
ADD https://raw.githubusercontent.com/yhirose/cpp-httplib/v0.26.0/httplib.h ./httplib.h
COPY CMakeLists.txt main.cpp ./
RUN cmake -B b -DCMAKE_BUILD_TYPE=Release . && cmake --build b -j4 && dpkg-query -W opentelemetry-cpp > /versions.txt

FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends opentelemetry-cpp ca-certificates && rm -rf /var/lib/apt/lists/* || \
    (apt-get update && apt-get install -y --no-install-recommends opentelemetry-cpp ca-certificates && rm -rf /var/lib/apt/lists/*)
COPY --from=build /src/b/qa /qa
COPY --from=build /versions.txt /versions.txt
ENTRYPOINT ["/qa"]
