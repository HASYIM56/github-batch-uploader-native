package biometricdb

import (
	"errors"
	"strings"
)

// ErrForbiddenBiometricData is returned if any caller attempts to store raw
// fingerprint images, templates, patterns, or minutiae inside the local database.
var ErrForbiddenBiometricData = errors.New("biometric templates, images, or patterns must never be stored in local database")

// FingerprintConfig holds ONLY non-biometric security settings, policy preferences,
// and an Android Keystore HMAC integrity tag. Biometric templates are strictly managed by Android OS.
type FingerprintConfig struct {
	Enabled             bool   `json:"enabled"`
	RequireTwoStep      bool   `json:"requireTwoStep"`
	LockOnBackground    bool   `json:"lockOnBackground"`
	ReauthGraceSeconds  int64  `json:"reauthGraceSeconds"`
	KeystoreKeyAlias    string `json:"keystoreKeyAlias"`
	PolicyVersion       int    `json:"policyVersion"`
	PolicyHmacHex       string `json:"policyHmacHex"`
	UpdatedAtMs         int64  `json:"updatedAtMs"`
}

// AuthMetadata tracks sanitized authentication session metadata and lockout counters.
type AuthMetadata struct {
	LastAuthEpochMs          int64  `json:"lastAuthEpochMs"`
	LastAuthStageCompleted   int    `json:"lastAuthStageCompleted"`
	FailedAttemptCount       int    `json:"failedAttemptCount"`
	LockoutUntilMs           int64  `json:"lockoutUntilMs"`
	DeviceCapabilityCode     string `json:"deviceCapabilityCode"`
	TotalSuccessfulUnlocks   int64  `json:"totalSuccessfulUnlocks"`
	TotalFailedAttempts      int64  `json:"totalFailedAttempts"`
	TamperEventsDetected     int64  `json:"tamperEventsDetected"`
	LastEventCode            string `json:"lastEventCode"`
}

// AuthAuditEvent stores a sanitized security event without any biometric payload or secrets.
type AuthAuditEvent struct {
	ID         string `json:"id"`
	Timestamp  int64  `json:"timestamp"`
	EventCode  string `json:"eventCode"`
	Stage      int    `json:"stage"`
	Outcome    string `json:"outcome"`
	Message    string `json:"message"`
	DeviceInfo string `json:"deviceInfo,omitempty"`
}

// StoreSnapshot combines configuration and metadata for diagnostic inspection.
type StoreSnapshot struct {
	Engine   string            `json:"engine"`
	Config   FingerprintConfig `json:"config"`
	Metadata AuthMetadata      `json:"metadata"`
}

var forbiddenPayloadTerms = []string{
	"fingerprint_template",
	"fingerprint_image",
	"biometric_template",
	"minutiae",
	"raw_ridge",
	"fmd_data",
	"iso19794",
}

func validateNoBiometricPayload(raw string) error {
	lower := strings.ToLower(raw)
	for _, term := range forbiddenPayloadTerms {
		if strings.Contains(lower, term) {
			return ErrForbiddenBiometricData
		}
	}
	return nil
}

func defaultConfig() FingerprintConfig {
	return FingerprintConfig{
		Enabled:            false,
		RequireTwoStep:     true,
		LockOnBackground:   true,
		ReauthGraceSeconds: 0,
		KeystoreKeyAlias:   "com.hasyim56.batchuploader.biometric.auth_key",
		PolicyVersion:      1,
		PolicyHmacHex:      "",
		UpdatedAtMs:        0,
	}
}

func defaultMetadata() AuthMetadata {
	return AuthMetadata{
		LastAuthEpochMs:        0,
		LastAuthStageCompleted: 0,
		FailedAttemptCount:     0,
		LockoutUntilMs:         0,
		DeviceCapabilityCode:   "UNKNOWN",
		TotalSuccessfulUnlocks: 0,
		TotalFailedAttempts:    0,
		TamperEventsDetected:   0,
		LastEventCode:          "INIT",
	}
}
