# -------------------------------------------------------------
# Etapa 1: Builder (Maven + Temurin JDK 17)
# -------------------------------------------------------------
FROM maven:3-eclipse-temurin-17 AS builder

WORKDIR /app

COPY pom.xml .
RUN mvn -q dependency:go-offline

COPY src ./src
RUN mvn -q clean package -DskipTests


# -------------------------------------------------------------
# Etapa 2: Runtime (Temurin JRE 17)
# -------------------------------------------------------------
FROM eclipse-temurin:17-jre

WORKDIR /app
COPY --from=builder /app/target/*.jar app.jar

ENTRYPOINT ["java", "-jar", "app.jar"]
