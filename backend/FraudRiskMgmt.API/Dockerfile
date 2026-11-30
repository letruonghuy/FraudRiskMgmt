FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src

COPY FraudRiskMgmt.API/FraudRiskMgmt.API.csproj FraudRiskMgmt.API/
RUN dotnet restore FraudRiskMgmt.API/FraudRiskMgmt.API.csproj

COPY FraudRiskMgmt.API/ FraudRiskMgmt.API/
RUN dotnet publish FraudRiskMgmt.API/FraudRiskMgmt.API.csproj -c Release -o /app/publish --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:8.0 AS runtime
WORKDIR /app
COPY --from=build /app/publish .

ENV ASPNETCORE_URLS=http://+:8080
EXPOSE 8080

ENTRYPOINT ["dotnet", "FraudRiskMgmt.API.dll"]