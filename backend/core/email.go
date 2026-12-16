package core

import (
	"bytes"
	"fmt"
	"net/smtp"
	"os"
	"time"
)

// EmailClient 邮件发送客户端接口
type EmailClient interface {
	SendOTP(to, code string) error
	SendWelcome(to, nickname string) error
	SendKarmaAlert(to string, karmaDelta int64, reason string) error
}

// SMTPClient 基于标准 SMTP 协议的邮件客户端
type SMTPClient struct {
	host     string
	port     string
	username string
	password string
	from     string
}

// NewSMTPClient 从环境变量创建 SMTP 客户端
func NewSMTPClient() EmailClient {
	host := os.Getenv("SMTP_HOST")
	if host == "" {
		host = "smtp.resend.com"
	}
	port := os.Getenv("SMTP_PORT")
	if port == "" {
		port = "587"
	}
	username := os.Getenv("SMTP_USER")
	if username == "" {
		username = "resend"
	}
	password := os.Getenv("SMTP_PASS")
	from := os.Getenv("FROM_EMAIL")
	if from == "" {
		from = "noreply@tokennet.ai"
	}

	return &SMTPClient{
		host:     host,
		port:     port,
		username: username,
		password: password,
		from:     from,
	}
}

// IsConfigured 检查 SMTP 是否已配置（有密码就算配置）
func (s *SMTPClient) IsConfigured() bool {
	return s.password != ""
}

// SendOTP 发送验证码邮件
func (s *SMTPClient) SendOTP(to, code string) error {
	if !s.IsConfigured() {
		return fmt.Errorf("SMTP not configured: SMTP_PASS environment variable is required")
	}

	subject := "TokenNet 验证码"
	body := fmt.Sprintf(`<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #f5f5f5; padding: 40px; }
        .container { max-width: 400px; margin: 0 auto; background: white; border-radius: 12px; padding: 32px; box-shadow: 0 4px 20px rgba(0,0,0,0.08); }
        .logo { text-align: center; margin-bottom: 24px; }
        .logo-text { font-size: 24px; font-weight: 700; color: #10b981; }
        .title { font-size: 18px; font-weight: 600; color: #1f2937; margin-bottom: 16px; text-align: center; }
        .code { font-size: 32px; font-weight: 700; color: #10b981; letter-spacing: 8px; text-align: center; padding: 20px; background: #f0fdf4; border-radius: 8px; margin: 20px 0; }
        .hint { font-size: 13px; color: #6b7280; text-align: center; line-height: 1.6; }
        .footer { font-size: 12px; color: #9ca3af; text-align: center; margin-top: 24px; padding-top: 16px; border-top: 1px solid #e5e7eb; }
    </style>
</head>
<body>
    <div class="container">
        <div class="logo"><span class="logo-text">TokenNet</span></div>
        <div class="title">您的登录验证码</div>
        <div class="code">%s</div>
        <div class="hint">验证码有效期 5 分钟，请勿向他人泄露。<br>如非本人操作，请忽略此邮件。</div>
        <div class="footer">TokenNet - P2P AI 算力互助网络</div>
    </div>
</body>
</html>`, code)

	return s.sendEmail(to, subject, body, true)
}

// SendWelcome 发送欢迎邮件
func (s *SMTPClient) SendWelcome(to, nickname string) error {
	if !s.IsConfigured() {
		return fmt.Errorf("SMTP not configured")
	}

	if nickname == "" {
		nickname = "新用户"
	}

	subject := "欢迎来到 TokenNet"
	body := fmt.Sprintf(`<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #f5f5f5; padding: 40px; }
        .container { max-width: 480px; margin: 0 auto; background: white; border-radius: 12px; padding: 32px; box-shadow: 0 4px 20px rgba(0,0,0,0.08); }
        .logo { text-align: center; margin-bottom: 24px; }
        .logo-text { font-size: 24px; font-weight: 700; color: #10b981; }
        .title { font-size: 20px; font-weight: 600; color: #1f2937; margin-bottom: 16px; }
        .content { font-size: 14px; color: #4b5563; line-height: 1.8; }
        .highlight { color: #10b981; font-weight: 600; }
        .steps { background: #f9fafb; border-radius: 8px; padding: 16px 20px; margin: 20px 0; }
        .step { font-size: 13px; color: #374151; margin: 8px 0; padding-left: 20px; position: relative; }
        .step::before { content: "✓"; position: absolute; left: 0; color: #10b981; font-weight: 700; }
        .footer { font-size: 12px; color: #9ca3af; text-align: center; margin-top: 24px; padding-top: 16px; border-top: 1px solid #e5e7eb; }
    </style>
</head>
<body>
    <div class="container">
        <div class="logo"><span class="logo-text">TokenNet</span></div>
        <div class="title">欢迎，%s！</div>
        <div class="content">
            您已成功加入 <span class="highlight">TokenNet</span> —— 全球首个去中心化 AI 算力互助网络。
            <br><br>
            作为新用户，您已获得 <span class="highlight">10,000 Karma</span> 初始积分（新手保护期 7 天）。
        </div>
        <div class="steps">
            <div class="step">做种闲置 API Key，赚取 Karma 积分</div>
            <div class="step">用 Karma 免费调用全网大模型</div>
            <div class="step">邀请好友，共享算力红利</div>
        </div>
        <div class="footer">TokenNet - 零法币，纯开源</div>
    </div>
</body>
</html>`, nickname)

	return s.sendEmail(to, subject, body, true)
}

// SendKarmaAlert 发送 Karma 变动提醒
func (s *SMTPClient) SendKarmaAlert(to string, karmaDelta int64, reason string) error {
	if !s.IsConfigured() {
		return fmt.Errorf("SMTP not configured")
	}

	action := "增加"
	color := "#10b981"
	if karmaDelta < 0 {
		action = "减少"
		color = "#ef4444"
	}

	subject := fmt.Sprintf("TokenNet Karma %s提醒", action)
	body := fmt.Sprintf(`<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #f5f5f5; padding: 40px; }
        .container { max-width: 400px; margin: 0 auto; background: white; border-radius: 12px; padding: 32px; box-shadow: 0 4px 20px rgba(0,0,0,0.08); }
        .logo { text-align: center; margin-bottom: 24px; }
        .logo-text { font-size: 24px; font-weight: 700; color: #10b981; }
        .title { font-size: 18px; font-weight: 600; color: #1f2937; margin-bottom: 16px; text-align: center; }
        .delta { font-size: 28px; font-weight: 700; color: %s; text-align: center; padding: 16px; background: #f9fafb; border-radius: 8px; margin: 16px 0; }
        .reason { font-size: 13px; color: #6b7280; text-align: center; margin-bottom: 20px; }
        .hint { font-size: 12px; color: #9ca3af; text-align: center; }
        .footer { font-size: 12px; color: #9ca3af; text-align: center; margin-top: 24px; padding-top: 16px; border-top: 1px solid #e5e7eb; }
    </style>
</head>
<body>
    <div class="container">
        <div class="logo"><span class="logo-text">TokenNet</span></div>
        <div class="title">您的 Karma 积分%s了</div>
        <div class="delta">%+d</div>
        <div class="reason">原因：%s</div>
        <div class="hint">可在 TokenNet 应用中查看详细账单</div>
        <div class="footer">TokenNet - P2P AI 算力互助网络</div>
    </div>
</body>
</html>`, color, action, karmaDelta, reason)

	return s.sendEmail(to, subject, body, true)
}

// sendEmail 底层邮件发送
func (s *SMTPClient) sendEmail(to, subject, body string, isHTML bool) error {
	// 构造邮件头
	var buf bytes.Buffer
	buf.WriteString(fmt.Sprintf("From: %s\r\n", s.from))
	buf.WriteString(fmt.Sprintf("To: %s\r\n", to))
	buf.WriteString(fmt.Sprintf("Subject: %s\r\n", subject))
	buf.WriteString(fmt.Sprintf("Date: %s\r\n", time.Now().Format(time.RFC1123)))

	if isHTML {
		buf.WriteString("Content-Type: text/html; charset=UTF-8\r\n")
	} else {
		buf.WriteString("Content-Type: text/plain; charset=UTF-8\r\n")
	}

	buf.WriteString("MIME-Version: 1.0\r\n")
	buf.WriteString("\r\n")
	buf.WriteString(body)

	// 发送邮件
	addr := fmt.Sprintf("%s:%s", s.host, s.port)
	auth := smtp.PlainAuth("", s.username, s.password, s.host)

	toList := []string{to}
	err := smtp.SendMail(addr, auth, s.from, toList, buf.Bytes())
	if err != nil {
		return fmt.Errorf("smtp send failed: %w", err)
	}

	return nil
}

// MockEmailClient 模拟邮件客户端（用于开发测试）
type MockEmailClient struct {
	lastOTP   string
	lastEmail string
}

// NewMockEmailClient 创建模拟邮件客户端
func NewMockEmailClient() EmailClient {
	return &MockEmailClient{}
}

func (m *MockEmailClient) SendOTP(to, code string) error {
	m.lastEmail = to
	m.lastOTP = code
	// 打印到日志，方便开发时查看
	fmt.Printf("\n[MOCK EMAIL] To: %s\n[MOCK EMAIL] OTP Code: %s\n\n", to, code)
	return nil
}

func (m *MockEmailClient) SendWelcome(to, nickname string) error {
	fmt.Printf("[MOCK EMAIL] Welcome email sent to %s (nickname: %s)\n", to, nickname)
	return nil
}

func (m *MockEmailClient) SendKarmaAlert(to string, karmaDelta int64, reason string) error {
	fmt.Printf("[MOCK EMAIL] Karma alert to %s: %+d (%s)\n", to, karmaDelta, reason)
	return nil
}

// GetLastOTP 获取最后一次发送的验证码（仅用于测试）
func (m *MockEmailClient) GetLastOTP() (email, code string) {
	return m.lastEmail, m.lastOTP
}

// CreateEmailClient 根据环境自动创建邮件客户端
// 如果配置了 SMTP_PASS 就用真实客户端，否则用模拟客户端
func CreateEmailClient() EmailClient {
	if os.Getenv("SMTP_PASS") != "" {
		return NewSMTPClient()
	}
	return NewMockEmailClient()
}

// 全局邮件客户端实例（延迟初始化）
var globalEmailClient EmailClient

// InitEmailClient 初始化全局邮件客户端
func InitEmailClient() {
	globalEmailClient = CreateEmailClient()
}

// GetEmailClient 获取全局邮件客户端
func GetEmailClient() EmailClient {
	if globalEmailClient == nil {
		InitEmailClient()
	}
	return globalEmailClient
}
