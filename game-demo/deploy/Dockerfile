# 五小龙棋牌室后端镜像：Spring Boot fat jar + SQLite（数据落在 /data）
# 构建上下文 = 服务器 /home/ubuntu/fj/（app.jar 与本文件同目录），见 deploy/DEPLOY.md
FROM eclipse-temurin:21-jre-alpine

WORKDIR /app

COPY app.jar app.jar

# uid/gid 1000 对齐宿主机 ubuntu 用户：绑定挂载 /home/ubuntu/fj/data 后容器内可直接读写
RUN addgroup -g 1000 fd \
    && adduser -D -u 1000 -G fd fd \
    && mkdir -p /data \
    && chown -R fd:fd /data
USER fd

# SQLite 落在挂载卷；DatabaseInitializer 按此 URL 自动建父目录并开启 WAL
ENV SPRING_DATASOURCE_URL=jdbc:sqlite:/data/five-dragon.db
EXPOSE 8080
ENTRYPOINT ["java", "-Xms128m", "-Xmx768m", "-jar", "app.jar"]
