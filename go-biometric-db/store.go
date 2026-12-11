// Package biometricdb implements a local transactional bbolt database engine
// for storing fingerprint security configuration, preferences, and sanitized
// authentication metadata. Compiled to Android AAR via gomobile bind.
//
// Security invariant: raw biometric images, patterns, or templates are NEVER
// accepted, persisted, or processed by this package.
package biometricdb

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"sync"
	"time"

	bolt "go.etcd.io/bbolt"
)

const (
	bucketConfig   = "fingerprint_config"
	bucketMetadata = "auth_metadata"
	bucketAudit    = "auth_audit_events"

	keyActiveConfig   = "active_config"
	keyActiveMetadata = "active_metadata"

	maxAuditEntries = 100
)

// Store wraps a bbolt embedded database with thread-safe operations suitable
// for gomobile Android bindings.
type Store struct {
	mu     sync.RWMutex
	db     *bolt.DB
	dbPath string
	closed bool
}

// NewStore opens or creates the local bbolt database at dbPath and initializes buckets.
func NewStore(dbPath string) (*Store, error) {
	cleanPath := strings.TrimSpace(dbPath)
	if cleanPath == "" {
		return nil, errors.New("database path must not be empty")
	}
	cleanPath = filepath.Clean(cleanPath)

	db, err := bolt.Open(cleanPath, 0600, &bolt.Options{
		Timeout: 2 * time.Second,
	})
	if err != nil {
		return nil, fmt.Errorf("open bbolt store: %w", err)
	}

	err = db.Update(func(tx *bolt.Tx) error {
		if _, err := tx.CreateBucketIfNotExists([]byte(bucketConfig)); err != nil {
			return err
		}
		if _, err := tx.CreateBucketIfNotExists([]byte(bucketMetadata)); err != nil {
			return err
		}
		if _, err := tx.CreateBucketIfNotExists([]byte(bucketAudit)); err != nil {
			return err
		}

		cfgBucket := tx.Bucket([]byte(bucketConfig))
		if cfgBucket.Get([]byte(keyActiveConfig)) == nil {
			raw, err := json.Marshal(defaultConfig())
			if err != nil {
				return err
			}
			if err := cfgBucket.Put([]byte(keyActiveConfig), raw); err != nil {
				return err
			}
		}

		metaBucket := tx.Bucket([]byte(bucketMetadata))
		if metaBucket.Get([]byte(keyActiveMetadata)) == nil {
			raw, err := json.Marshal(defaultMetadata())
			if err != nil {
				return err
			}
			if err := metaBucket.Put([]byte(keyActiveMetadata), raw); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("initialize bbolt buckets: %w", err)
	}

	return &Store{
		db:     db,
		dbPath: cleanPath,
	}, nil
}

// Close closes the underlying bbolt database handle safely.
func (s *Store) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.db == nil {
		return nil
	}
	s.closed = true
	return s.db.Close()
}

// EngineInfo returns a static engine identifier for native diagnostics.
func (s *Store) EngineInfo() string {
	return "go-bbolt-v1.3"
}

// GetConfigJSON returns the stored FingerprintConfig serialized as JSON.
func (s *Store) GetConfigJSON() (string, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.closed || s.db == nil {
		return "", errors.New("store is closed")
	}

	cfg := defaultConfig()
	err := s.db.View(func(tx *bolt.Tx) error {
		b := tx.Bucket([]byte(bucketConfig))
		if b == nil {
			return nil
		}
		raw := b.Get([]byte(keyActiveConfig))
		if len(raw) == 0 {
			return nil
		}
		return json.Unmarshal(raw, &cfg)
	})
	if err != nil {
		return "", err
	}

	out, err := json.Marshal(cfg)
	if err != nil {
		return "", err
	}
	return string(out), nil
}

// SaveConfigJSON validates and atomically persists FingerprintConfig JSON.
func (s *Store) SaveConfigJSON(configJSON string) error {
	if err := validateNoBiometricPayload(configJSON); err != nil {
		return err
	}

	var cfg FingerprintConfig
	if err := json.Unmarshal([]byte(configJSON), &cfg); err != nil {
		return fmt.Errorf("invalid config json: %w", err)
	}

	if cfg.ReauthGraceSeconds < 0 {
		cfg.ReauthGraceSeconds = 0
	}
	if cfg.ReauthGraceSeconds > 3600 {
		cfg.ReauthGraceSeconds = 3600
	}
	if cfg.PolicyVersion <= 0 {
		cfg.PolicyVersion = 1
	}
	if strings.TrimSpace(cfg.KeystoreKeyAlias) == "" {
		cfg.KeystoreKeyAlias = defaultConfig().KeystoreKeyAlias
	}
	if cfg.UpdatedAtMs <= 0 {
		cfg.UpdatedAtMs = time.Now().UnixMilli()
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.db == nil {
		return errors.New("store is closed")
	}

	raw, err := json.Marshal(cfg)
	if err != nil {
		return err
	}

	return s.db.Update(func(tx *bolt.Tx) error {
		b := tx.Bucket([]byte(bucketConfig))
		if b == nil {
			return errors.New("config bucket missing")
		}
		return b.Put([]byte(keyActiveConfig), raw)
	})
}

// VerifyPolicyDigest performs constant-time comparison against the stored Keystore HMAC tag.
func (s *Store) VerifyPolicyDigest(expectedHmacHex string) (bool, error) {
	cfgJSON, err := s.GetConfigJSON()
	if err != nil {
		return false, err
	}
	var cfg FingerprintConfig
	if err := json.Unmarshal([]byte(cfgJSON), &cfg); err != nil {
		return false, err
	}
	stored := strings.TrimSpace(strings.ToLower(cfg.PolicyHmacHex))
	expected := strings.TrimSpace(strings.ToLower(expectedHmacHex))
	if stored == "" || expected == "" || len(stored) != len(expected) {
		return false, nil
	}
	return subtle.ConstantTimeCompare([]byte(stored), []byte(expected)) == 1, nil
}

// GetAuthStatsJSON returns AuthMetadata as JSON.
func (s *Store) GetAuthStatsJSON() (string, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.closed || s.db == nil {
		return "", errors.New("store is closed")
	}

	meta := defaultMetadata()
	err := s.db.View(func(tx *bolt.Tx) error {
		b := tx.Bucket([]byte(bucketMetadata))
		if b == nil {
			return nil
		}
		raw := b.Get([]byte(keyActiveMetadata))
		if len(raw) == 0 {
			return nil
		}
		return json.Unmarshal(raw, &meta)
	})
	if err != nil {
		return "", err
	}

	out, err := json.Marshal(meta)
	if err != nil {
		return "", err
	}
	return string(out), nil
}

// SaveAuthStatsJSON persists updated AuthMetadata JSON atomically.
func (s *Store) SaveAuthStatsJSON(metaJSON string) error {
	if err := validateNoBiometricPayload(metaJSON); err != nil {
		return err
	}
	var meta AuthMetadata
	if err := json.Unmarshal([]byte(metaJSON), &meta); err != nil {
		return fmt.Errorf("invalid metadata json: %w", err)
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.db == nil {
		return errors.New("store is closed")
	}

	raw, err := json.Marshal(meta)
	if err != nil {
		return err
	}

	return s.db.Update(func(tx *bolt.Tx) error {
		b := tx.Bucket([]byte(bucketMetadata))
		if b == nil {
			return errors.New("metadata bucket missing")
		}
		return b.Put([]byte(keyActiveMetadata), raw)
	})
}

// RecordAuthEventJSON appends a sanitized security event and updates AuthMetadata counters.
func (s *Store) RecordAuthEventJSON(eventJSON string) error {
	if err := validateNoBiometricPayload(eventJSON); err != nil {
		return err
	}

	var ev AuthAuditEvent
	if err := json.Unmarshal([]byte(eventJSON), &ev); err != nil {
		return fmt.Errorf("invalid audit event json: %w", err)
	}
	if ev.Timestamp <= 0 {
		ev.Timestamp = time.Now().UnixMilli()
	}
	ev.EventCode = strings.TrimSpace(ev.EventCode)
	if ev.EventCode == "" {
		ev.EventCode = "AUTH_EVENT"
	}
	if len(ev.Message) > 280 {
		ev.Message = ev.Message[:280]
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.db == nil {
		return errors.New("store is closed")
	}

	return s.db.Update(func(tx *bolt.Tx) error {
		auditBucket := tx.Bucket([]byte(bucketAudit))
		if auditBucket == nil {
			return errors.New("audit bucket missing")
		}

		seq, err := auditBucket.NextSequence()
		if err != nil {
			return err
		}
		if strings.TrimSpace(ev.ID) == "" {
			ev.ID = fmt.Sprintf("evt-%010d-%d", seq, ev.Timestamp)
		}
		key := []byte(fmt.Sprintf("%016d", seq))
		evBytes, err := json.Marshal(ev)
		if err != nil {
			return err
		}
		if err := auditBucket.Put(key, evBytes); err != nil {
			return err
		}

		// Prune oldest audit entries beyond maxAuditEntries
		stats := auditBucket.Stats()
		if stats.KeyN > maxAuditEntries {
			excess := stats.KeyN - maxAuditEntries
			c := auditBucket.Cursor()
			for k, _ := c.First(); k != nil && excess > 0; k, _ = c.Next() {
				if err := auditBucket.Delete(k); err != nil {
					return err
				}
				excess--
			}
		}

		// Update metadata counters atomically in the same transaction
		metaBucket := tx.Bucket([]byte(bucketMetadata))
		meta := defaultMetadata()
		if rawMeta := metaBucket.Get([]byte(keyActiveMetadata)); len(rawMeta) > 0 {
			_ = json.Unmarshal(rawMeta, &meta)
		}
		meta.LastEventCode = ev.EventCode

		switch ev.EventCode {
		case "AUTH_STAGE_1_OK":
			meta.LastAuthStageCompleted = 1
			meta.FailedAttemptCount = 0
		case "AUTH_STAGE_2_OK":
			meta.LastAuthStageCompleted = 2
			meta.LastAuthEpochMs = ev.Timestamp
			meta.FailedAttemptCount = 0
			meta.LockoutUntilMs = 0
			meta.TotalSuccessfulUnlocks++
		case "AUTH_FAILED":
			meta.FailedAttemptCount++
			meta.TotalFailedAttempts++
		case "AUTH_LOCKOUT":
			meta.FailedAttemptCount++
			meta.TotalFailedAttempts++
			meta.LockoutUntilMs = ev.Timestamp + 30_000
		case "CONFIG_TAMPER_DETECTED":
			meta.TamperEventsDetected++
		}

		metaBytes, err := json.Marshal(meta)
		if err != nil {
			return err
		}
		return metaBucket.Put([]byte(keyActiveMetadata), metaBytes)
	})
}

// GetAuditEventsJSON returns the latest limit audit events (newest first) as JSON array.
func (s *Store) GetAuditEventsJSON(limit int) (string, error) {
	if limit <= 0 || limit > maxAuditEntries {
		limit = 30
	}

	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.closed || s.db == nil {
		return "", errors.New("store is closed")
	}

	events := make([]AuthAuditEvent, 0, limit)
	err := s.db.View(func(tx *bolt.Tx) error {
		b := tx.Bucket([]byte(bucketAudit))
		if b == nil {
			return nil
		}
		c := b.Cursor()
		for k, v := c.Last(); k != nil && len(events) < limit; k, v = c.Prev() {
			var ev AuthAuditEvent
			if err := json.Unmarshal(v, &ev); err == nil {
				events = append(events, ev)
			}
		}
		return nil
	})
	if err != nil {
		return "", err
	}

	out, err := json.Marshal(events)
	if err != nil {
		return "", err
	}
	return string(out), nil
}

// ResetFailedAttempts clears transient failed attempt and lockout counters.
func (s *Store) ResetFailedAttempts() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.db == nil {
		return errors.New("store is closed")
	}

	return s.db.Update(func(tx *bolt.Tx) error {
		metaBucket := tx.Bucket([]byte(bucketMetadata))
		meta := defaultMetadata()
		if raw := metaBucket.Get([]byte(keyActiveMetadata)); len(raw) > 0 {
			_ = json.Unmarshal(raw, &meta)
		}
		meta.FailedAttemptCount = 0
		meta.LockoutUntilMs = 0
		rawOut, err := json.Marshal(meta)
		if err != nil {
			return err
		}
		return metaBucket.Put([]byte(keyActiveMetadata), rawOut)
	})
}
