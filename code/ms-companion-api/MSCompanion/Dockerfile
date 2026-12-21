FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src

COPY global.json Directory.Build.props MSCompanion.sln ./
COPY MSCompanion.Domain/MSCompanion.Domain.csproj MSCompanion.Domain/
COPY MSCompanion.Data/MSCompanion.Data.csproj MSCompanion.Data/
COPY MSCompanion.Api/MSCompanion.Api.csproj MSCompanion.Api/
RUN dotnet restore MSCompanion.Api/MSCompanion.Api.csproj

COPY MSCompanion.Domain/ MSCompanion.Domain/
COPY MSCompanion.Data/ MSCompanion.Data/
COPY MSCompanion.Api/ MSCompanion.Api/
RUN dotnet publish MSCompanion.Api/MSCompanion.Api.csproj -c Release -o /app --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /app .

ENV ASPNETCORE_HTTP_PORTS=8080 \
    ASPNETCORE_ENVIRONMENT=Production \
    ASPNETCORE_FORWARDEDHEADERS_ENABLED=true
EXPOSE 8080

USER $APP_UID
ENTRYPOINT ["dotnet", "MSCompanion.Api.dll"]
