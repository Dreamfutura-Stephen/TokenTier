package core

import (
	"testing"
	"time"
)

func TestBuildShareSessionParticipantsStableWithinSession(t *testing.T) {
	now := time.Date(2026, 4, 8, 12, 0, 0, 0, time.UTC)
	participants := BuildShareSessionParticipants("session-1", "peer-a", "peer-b", now, time.Hour)
	if len(participants) != 2 {
		t.Fatalf("expected 2 participants, got %d", len(participants))
	}
	if participants[0].SessionAlias == participants[1].SessionAlias {
		t.Fatalf("requester and provider aliases must differ within a session")
	}

	requesterAgain := BuildSessionParticipantAlias("session-1", "peer-a", ShareSessionRoleRequester, AliasEpoch(now), now, time.Hour)
	if requesterAgain.SessionAlias != participants[0].SessionAlias {
		t.Fatalf("expected stable alias within the same session")
	}
	if requesterAgain.InternalActorID != participants[0].InternalActorID {
		t.Fatalf("expected stable internal actor within the same session")
	}
}

func TestBuildShareSessionParticipantsRotateAcrossEpochs(t *testing.T) {
	dayOne := time.Date(2026, 4, 8, 12, 0, 0, 0, time.UTC)
	dayTwo := dayOne.Add(24 * time.Hour)

	dayOneAlias := BuildSessionParticipantAlias("session-1", "peer-a", ShareSessionRoleRequester, AliasEpoch(dayOne), dayOne, time.Hour)
	dayTwoAlias := BuildSessionParticipantAlias("session-2", "peer-a", ShareSessionRoleRequester, AliasEpoch(dayTwo), dayTwo, time.Hour)
	if dayOneAlias.SessionAlias == dayTwoAlias.SessionAlias {
		t.Fatalf("expected new sessions under a new alias epoch to rotate aliases")
	}
}
