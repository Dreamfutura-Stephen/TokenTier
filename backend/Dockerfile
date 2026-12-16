FROM golang:1.21-alpine AS builder
WORKDIR /app
# 修正缺少 GOPROXY 导致下载失败的问题（国内网络适配）
RUN go env -w GOPROXY=https://goproxy.io,direct

# 将代码复制进容器
COPY . .

# 下载依赖并编译
RUN go mod init tokenloop || true
# 强制创建 dummy 的 go.mod 以防本地没有
RUN go mod tidy
RUN go build -o tokenloop-server ./main.go

FROM alpine:latest
WORKDIR /root/
# 安装一些基础证书
RUN apk --no-cache add ca-certificates
COPY --from=builder /app/tokenloop-server .

EXPOSE 8080
CMD ["./tokenloop-server"]
