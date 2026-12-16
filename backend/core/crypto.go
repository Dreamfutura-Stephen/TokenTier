package core

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
)

// CryptoEngine 负责 P2P 网关与做种节点之间通信的沙盒加密
// 根据 OPECSPEC，需要支持 AES-GCM 加密确保流量不被中途窃取
type CryptoEngine struct {
	MasterKey []byte // 32字节，用于 AES-256
}

func NewCryptoEngine(key string) (*CryptoEngine, error) {
	if len(key) != 32 && len(key) != 16 && len(key) != 24 {
		return nil, errors.New("invalid key length: must be 16, 24, or 32 bytes")
	}
	return &CryptoEngine{MasterKey: []byte(key)}, nil
}

// EncryptPayload 加密发送给做种节点的 Payload
// 返回 Base64 编码的密文串
func (c *CryptoEngine) EncryptPayload(payload []byte) (string, error) {
	block, err := aes.NewCipher(c.MasterKey)
	if err != nil {
		return "", err
	}

	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}

	nonce := make([]byte, gcm.NonceSize())
	if _, err = io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}

	// Ciphertext = gcm.Seal(nonce, nonce, payload, nil) 将 nonce 和密文打包在一起
	ciphertext := gcm.Seal(nonce, nonce, payload, nil)
	return base64.StdEncoding.EncodeToString(ciphertext), nil
}

// DecryptPayload 解密来自做种节点的 Payload
// 输入 Base64 编码串，返回明文
func (c *CryptoEngine) DecryptPayload(encoded string) ([]byte, error) {
	data, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return nil, fmt.Errorf("base64 decode error: %v", err)
	}

	block, err := aes.NewCipher(c.MasterKey)
	if err != nil {
		return nil, err
	}

	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}

	nonceSize := gcm.NonceSize()
	if len(data) < nonceSize {
		return nil, errors.New("ciphertext too short")
	}

	nonce, ciphertext := data[:nonceSize], data[nonceSize:]
	plaintext, err := gcm.Open(nil, nonce, ciphertext, nil)
	if err != nil {
		return nil, fmt.Errorf("decrypt error: %v", err)
	}

	return plaintext, nil
}
