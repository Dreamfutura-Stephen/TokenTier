package core

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
	"time"
)

const (
	ShareSessionRoleRequester = "requester"
	ShareSessionRoleProvider  = "provider"
)

// ShareSessionParticipant captures the alias-facing participant identity used in a P2P share session.
type ShareSessionParticipant struct {
	ShareSessionID  string    `json:"share_session_id"`
	PeerID          string    `json:"peer_id"`
	Role            string    `json:"role"`
	InternalActorID string    `json:"internal_actor_id"`
	SessionAlias    string    `json:"session_alias"`
	AliasEpoch      string    `json:"alias_epoch"`
	CreatedAt       time.Time `json:"created_at"`
	ExpiresAt       time.Time `json:"expires_at"`
}

// AliasEpoch returns the daily alias epoch used for newly created sessions.
func AliasEpoch(now time.Time) string {
	return now.UTC().Format("20060102")
}

// BuildSessionParticipantAlias creates the persisted alias contract for a single share-session participant.
func BuildSessionParticipantAlias(shareSessionID, peerID, role, aliasEpoch string, now time.Time, ttl time.Duration) ShareSessionParticipant {
	internalActorID := shortDigest("actor", shareSessionID, peerID, role)
	sessionAlias := shortDigest("alias", aliasEpoch, shareSessionID, peerID, role)
	return ShareSessionParticipant{
		ShareSessionID:  shareSessionID,
		PeerID:          peerID,
		Role:            role,
		InternalActorID: internalActorID,
		SessionAlias:    fmt.Sprintf("tn-%s", sessionAlias),
		AliasEpoch:      aliasEpoch,
		CreatedAt:       now.UTC(),
		ExpiresAt:       now.UTC().Add(ttl),
	}
}

// BuildShareSessionParticipants builds the requester/provider aliases for a new share session.
func BuildShareSessionParticipants(shareSessionID, requesterPeerID, providerPeerID string, now time.Time, ttl time.Duration) []ShareSessionParticipant {
	epoch := AliasEpoch(now)
	return []ShareSessionParticipant{
		BuildSessionParticipantAlias(shareSessionID, requesterPeerID, ShareSessionRoleRequester, epoch, now, ttl),
		BuildSessionParticipantAlias(shareSessionID, providerPeerID, ShareSessionRoleProvider, epoch, now, ttl),
	}
}

func shortDigest(parts ...string) string {
	hash := sha256.Sum256([]byte(strings.Join(parts, "|")))
	return hex.EncodeToString(hash[:])[:16]
}
