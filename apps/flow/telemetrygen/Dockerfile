FROM python:3.13-alpine
WORKDIR /generator
COPY generate.py .
USER 10001:10001
ENTRYPOINT ["python", "-u", "generate.py"]
