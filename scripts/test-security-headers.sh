#!/bin/bash

# Script to test security headers on VacciChain frontend and backend
# Usage: ./scripts/test-security-headers.sh [URL]
# Default URL: http://localhost:3000

set -e

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

FRONTEND_URL="${1:-http://localhost:3000}"
BACKEND_URL="${2:-http://localhost:4000}"

# SPA routes that must all serve the production security policy
SPA_ROUTES=("/" "/dashboard" "/vaccinations" "/wallet" "/login" "/register")

# Wallet integrations the production CSP must allow
CSP_REQUIRED_SOURCES=(
    "default-src 'self'"
    "script-src"
    "connect-src"
    "https://*.walletconnect.com"
    "https://*.walletconnect.org"
    "wss://*.walletconnect.com"
    "https://*.metamask.io"
    "https://*.infura.io"
    "https://*.alchemy.com"
)

echo -e "${BLUE}🔒 VacciChain Security Headers Test${NC}"
echo -e "${BLUE}====================================${NC}\n"

# Function to check if a header exists and display it
check_header() {
    local url=$1
    local header_name=$2
    local expected=$3
    
    response=$(curl -s -I "$url" 2>/dev/null | grep -i "^${header_name}:" || echo "")
    
    if [ -n "$response" ]; then
        echo -e "${GREEN}✓${NC} ${header_name}: ${response#*: }"
        if [ -n "$expected" ]; then
            if echo "$response" | grep -qi "$expected"; then
                echo -e "  ${GREEN}→ Contains expected value: $expected${NC}"
            else
                echo -e "  ${RED}✗ Expected to contain: $expected${NC}"
                return 1
            fi
        fi
    else
        echo -e "${RED}✗${NC} ${header_name}: ${RED}NOT FOUND${NC}"
        return 1
    fi
}

# Function to assert a header does NOT contain a forbidden directive
check_header_absent() {
    local url=$1
    local header_name=$2
    local forbidden=$3

    response=$(curl -s -I "$url" 2>/dev/null | grep -i "^${header_name}:" || echo "")

    if [ -z "$response" ]; then
        echo -e "${RED}✗${NC} ${header_name}: ${RED}NOT FOUND${NC}"
        return 1
    fi

    if echo "$response" | grep -qi "$forbidden"; then
        echo -e "${RED}✗${NC} ${header_name} contains forbidden directive: $forbidden"
        return 1
    else
        echo -e "${GREEN}✓${NC} ${header_name} does not contain: $forbidden"
    fi
}

# Function to validate the production CSP on a given URL
check_csp_policy() {
    local url=$1
    local pass=true

    check_header "$url" "Content-Security-Policy" "default-src" || pass=false
    check_header_absent "$url" "Content-Security-Policy" "unsafe-eval" || pass=false

    for source in "${CSP_REQUIRED_SOURCES[@]}"; do
        check_header "$url" "Content-Security-Policy" "$source" || pass=false
    done

    [ "$pass" = true ]
}

# Function to validate the common security header set on a given URL
check_common_headers() {
    local url=$1
    local pass=true

    check_header "$url" "X-Frame-Options" "DENY" || pass=false
    check_header "$url" "X-Content-Type-Options" "nosniff" || pass=false
    check_header "$url" "Referrer-Policy" "strict-origin-when-cross-origin" || pass=false
    check_header "$url" "Permissions-Policy" "" || pass=false
    check_header "$url" "Strict-Transport-Security" "max-age=" || pass=false

    [ "$pass" = true ]
}

# Test Frontend SPA routes
echo -e "${BLUE}Testing Frontend: ${FRONTEND_URL}${NC}"
echo "----------------------------------------"

FRONTEND_PASS=true

for route in "${SPA_ROUTES[@]}"; do
    url="${FRONTEND_URL}${route}"
    echo -e "${BLUE}Route: ${route}${NC}"
    check_csp_policy "$url" || FRONTEND_PASS=false
    check_common_headers "$url" || FRONTEND_PASS=false
    echo ""
done

# Test Backend API
echo -e "${BLUE}Testing Backend API: ${BACKEND_URL}/health${NC}"
echo "----------------------------------------"

BACKEND_PASS=true

check_common_headers "${BACKEND_URL}/health" || BACKEND_PASS=false
check_header "${BACKEND_URL}/health" "Content-Security-Policy" "default-src" || BACKEND_PASS=false
check_header_absent "${BACKEND_URL}/health" "Content-Security-Policy" "unsafe-eval" || BACKEND_PASS=false

echo ""
echo -e "${BLUE}====================================${NC}"

# Summary
if [ "$FRONTEND_PASS" = true ] && [ "$BACKEND_PASS" = true ]; then
    echo -e "${GREEN}✓ All security headers are properly configured!${NC}"
    echo ""
    echo -e "${BLUE}Next steps:${NC}"
    echo "1. Test with securityheaders.com for comprehensive analysis"
    echo "2. Test with Mozilla Observatory: https://observatory.mozilla.org/"
    echo "3. Verify CSP doesn't break functionality in browser console"
    exit 0
else
    echo -e "${RED}✗ Some security headers are missing or misconfigured${NC}"
    echo ""
    echo -e "${YELLOW}Troubleshooting:${NC}"
    echo "1. Ensure Docker containers are running: docker compose up"
    echo "2. Check Nginx configuration: frontend/nginx.conf"
    echo "3. Check backend middleware: backend/src/middleware/securityHeaders.js"
    echo "4. Restart services after configuration changes"
    exit 1
fi
