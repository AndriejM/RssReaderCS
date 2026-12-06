# syntax=docker/dockerfile:1

# ---------- Build stage: Maven + JDK 25 ----------
FROM maven:3.10.2-eclipse-temurin-25-alpine AS build
WORKDIR /app

# Dependencies are cached in a separate layer: it is invalidated
# only when pom.xml changes, not on every source edit.
COPY pom.xml ./
RUN mvn -B -ntp dependency:go-offline

COPY src ./src
RUN mvn -B -ntp package -DskipTests

# ---------- Runtime stage: JRE 25 ----------
FROM eclipse-temurin:25-jre-alpine

# Run as a non-root user (the app writes nothing to disk).
RUN addgroup -S app && adduser -S app -G app
WORKDIR /app

# The Spring Boot repackaged jar is the only *.jar in target/
# (the pre-repackage one keeps the .jar.original suffix).
COPY --from=build /app/target/*.jar app.jar

USER app
EXPOSE 8080

ENTRYPOINT ["java", "-jar", "app.jar"]
