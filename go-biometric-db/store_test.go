package biometricdb

import (
	"encoding/json"
	"path/filepath"
	"testing"
)

func TestStoreConfigPersistenceAndHMAC(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "biometric_test.db")
	store, err := NewStore(dbPath)
	if err != nil {
		t.Fatalf("NewStore failed: %v", err)
	}
	defer store.Close()

	initialJSON, err := store.GetConfigJSON()
	if err != nil {
		t.Fatalf("GetConfigJSON failed: %v", err)
	}

	var cfg FingerprintConfig
	if err := json.Unmarshal([]byte(initialJSON), &cfg); err != nil {
		t.Fatalf("unmarshal initial config: %v", err)
	}
	if cfg.Enabled {
		t.Fatalf("expected default Enabled=false")
	}
	if !cfg.RequireTwoStep {
		t.Fatalf("expected default RequireTwoStep=true")
	}

	cfg.Enabled = true
	cfg.LockOnBackground = true
	cfg.ReauthGraceSeconds = 30
	cfg.PolicyHmacHex = "a1b2c3d4e5f6"
	raw, _ := json.Marshal(cfg)

	if err := store.SaveConfigJSON(string(raw)); err != nil {
		t.Fatalf("SaveConfigJSON failed: %v", err)
	}

	ok, err := store.VerifyPolicyDigest("A1B2C3D4E5F6")
	if err != nil || !ok {
		t.Fatalf("expected VerifyPolicyDigest=true, got ok=%v err=%v", ok, err)
	}
	tampered, err := store.VerifyPolicyDigest("deadbeef0000")
	if err != nil || tampered {
		t.Fatalf("expected VerifyPolicyDigest=false on mismatch, got %v", tampered)
	}
}

func TestStoreRejectsBiometricTemplatePayloads(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "biometric_reject.db")
	store, err := NewStore(dbPath)
	if err != nil {
		t.Fatalf("NewStore failed: %v", err)
	}
	defer store.Close()

	err = store.RecordAuthEventJSON(`{"eventCode":"AUTH","message":"fingerprint_template=abc"}`)
	if err != ErrForbiddenBiometricData {
		t.Fatalf("expected ErrForbiddenBiometricData, got %v", err)
	}
}

func TestStoreAuditTrailAndLockoutCounters(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "biometric_audit.db")
	store, err := NewStore(dbPath)
	if err != nil {
		t.Fatalf("NewStore failed: %v", err)
	}
	defer store.Close()

	_ = store.RecordAuthEventJSON(`{"eventCode":"AUTH_FAILED","stage":1,"outcome":"failed","message":"Sidik jari tidak dikenali"}`)
	_ = store.RecordAuthEventJSON(`{"eventCode":"AUTH_STAGE_1_OK","stage":1,"outcome":"success","message":"Tahap 1 berhasil"}`)
	_ = store.RecordAuthEventJSON(`{"eventCode":"AUTH_STAGE_2_OK","stage":2,"outcome":"success","message":"Tahap 2 berhasil"}`)

	statsJSON, err := store.GetAuthStatsJSON()
	if err != nil {
		t.Fatalf("GetAuthStatsJSON failed: %v", err)
	}
	var stats AuthMetadata
	if err := json.Unmarshal([]byte(statsJSON), &stats); err != nil {
		t.Fatalf("unmarshal stats: %v", err)
	}
	if stats.TotalSuccessfulUnlocks != 1 || stats.TotalFailedAttempts != 1 || stats.LastAuthStageCompleted != 2 {
		t.Fatalf("unexpected stats: %+v", stats)
	}

	eventsJSON, err := store.GetAuditEventsJSON(10)
	if err != nil {
		t.Fatalf("GetAuditEventsJSON failed: %v", err)
	}
	var events []AuthAuditEvent
	if err := json.Unmarshal([]byte(eventsJSON), &events); err != nil {
		t.Fatalf("unmarshal events: %v", err)
	}
	if len(events) != 3 || events[0].EventCode != "AUTH_STAGE_2_OK" {
		t.Fatalf("expected 3 events newest first, got %+v", events)
	}
}
