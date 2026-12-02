FROM mcr.microsoft.com/dotnet/sdk:9.0 AS build
WORKDIR /src
COPY tf.csproj .
RUN dotnet restore
COPY Program.cs .
RUN dotnet publish -c Release -o /app --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:9.0
WORKDIR /app
COPY --from=build /app .
ENTRYPOINT ["dotnet", "tf.dll"]
