#!/bin/bash
set -e

echo "🚀 WebDAV Proxy VPS Deployment Script (CentOS)"
echo "==============================================="

# Update system and install dependencies
echo "📦 Installing Node.js and Python..."
yum update -y
yum install -y nodejs npm python3 python3-pip

# Verify installations
echo "✓ Node.js version: $(node --version)"
echo "✓ npm version: $(npm --version)"
echo "✓ Python version: $(python3 --version)"

# Install Python guessit
echo "📦 Installing Python guessit..."
pip3 install guessit

# Create application directory
echo "📁 Setting up application directory..."
mkdir -p /opt/webdav-proxy
cd /opt/webdav-proxy

# Copy files from home directory
echo "📦 Copying application files..."
cp -r ~/proxy-server.js ~/scanner-guessit.js ~/package.json ~/package-lock.json ~/.env ~/rename-map.json ~/manual-overrides.json ~/needs-review.json ~/scan-state.json ~/torbox-proxy.service ~/torbox-scanner.service ~/torbox-scanner.timer ./ 2>/dev/null || true

# Install Node.js dependencies
echo "📦 Installing Node.js dependencies..."
npm install

# Set up systemd services
echo "⚙️ Configuring systemd services..."
cp torbox-proxy.service /etc/systemd/system/
cp torbox-scanner.service /etc/systemd/system/
cp torbox-scanner.timer /etc/systemd/system/

# Reload systemd
systemctl daemon-reload

# Enable and start services
echo "🚀 Starting services..."
systemctl enable torbox-proxy.service
systemctl enable torbox-scanner.timer
systemctl start torbox-proxy.service
systemctl start torbox-scanner.timer

# Check status
echo ""
echo "✅ Deployment complete!"
echo ""
echo "Service status:"
systemctl status torbox-proxy.service --no-pager -l
echo ""
echo "Scanner timer status:"
systemctl status torbox-scanner.timer --no-pager -l
echo ""
echo "🌐 WebDAV proxy should now be accessible on port 8080"
echo "📝 Check logs with: journalctl -u torbox-proxy.service -f"
