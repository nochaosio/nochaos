cmake_minimum_required(VERSION 3.20)
project(qa_cpp CXX)
set(CMAKE_CXX_STANDARD 17)
find_package(opentelemetry-cpp CONFIG REQUIRED)

add_executable(qa main.cpp)
target_include_directories(qa PRIVATE ${CMAKE_SOURCE_DIR})
target_link_libraries(qa PRIVATE ${OPENTELEMETRY_CPP_LIBRARIES})
