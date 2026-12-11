#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GO_DIR="$ROOT_DIR/go-biometric-db"
OUT_DIR="$ROOT_DIR/android/app/libs"
OUT_AAR="$OUT_DIR/biometricdb.aar"

mkdir -p "$OUT_DIR"

export GODEBUG="http2client=0"

cd "$GO_DIR"
go get -tool golang.org/x/mobile/cmd/gobind@latest
go get -tool golang.org/x/mobile/cmd/gomobile@latest
go mod tidy
go mod download all
go test -v ./...

go install golang.org/x/mobile/cmd/gobind
go install golang.org/x/mobile/cmd/gomobile
export PATH="$(go env GOPATH)/bin:$PATH"

gomobile init
for attempt in 1 2 3; do
  if gomobile bind -v -target=android -androidapi 23 -javapkg=com.hasyim56.batchuploader -o "$OUT_AAR" .; then
    break
  fi
  if [ "$attempt" -eq 3 ]; then
    echo "ERROR: gomobile bind failed after 3 attempts" >&2
    exit 1
  fi
  echo "gomobile bind attempt $attempt failed; retrying in 5s..."
  sleep 5
done

echo "Built Go Mobile Android AAR at: $OUT_AAR"
