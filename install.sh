#!/bin/bash
set -euo pipefail

# TorBox WebDAV Proxy Installation Script
# This script installs and configures the TorBox proxy on a Linux system

echo "🚀 TorBox WebDAV Proxy Installer"
echo "================================="
echo ""

# ==================== Checks ====================
echo "🔍 Checking requirements..."

# Check for root/sudo
if [[ $EUID -ne 0 ]]; then
   echo "❌ This script must be run as root or with sudo"
   exit 1
fi

# Check for Node.js
if ! command -v node &> /dev/null; then
    echo "❌ Node.js is not installed"
    echo "   Please install Node.js 18+ first:"
    echo "   curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -"
    echo "   sudo apt install -y nodejs"
    exit 1
fi

NODE_VERSION=$(node --version | cut -d'v' -f2 | cut -d'.' -f1)
if [ "$NODE_VERSION" -lt 18 ]; then
    echo "❌ Node.js version 18+ required (found: $(node --version))"
    exit 1
fi
echo "✓ Node.js $(node --version)"

# Check for npm
if ! command -v npm &> /dev/null; then
    echo "❌ npm is not installed"
    exit 1
fi
echo "✓ npm $(npm --version)"

# Check for systemd
if ! command -v systemctl &> /dev/null; then
    echo "❌ systemd is required but not found"
    exit 1
fi
echo "✓ systemd"

echo ""

# ==================== User Creation ====================
echo "👤 Creating torbox user..."

if id "torbox" &>/dev/null; then
    echo "✓ User 'torbox' already exists"
else
    useradd -r -s /bin/false -d /opt/torbox-proxy torbox
    echo "✓ Created user 'torbox'"
fi

echo ""

# ==================== Installation Directory ====================
echo "📁 Setting up installation directory..."

INSTALL_DIR="/opt/torbox-proxy"
mkdir -p "$INSTALL_DIR"

# Copy files
echo "   Copying application files..."
cp package.json "$INSTALL_DIR/"
cp proxy-server.js "$INSTALL_DIR/"
cp scanner.js "$INSTALL_DIR/"

# Set ownership
chown -R torbox:torbox "$INSTALL_DIR"
echo "✓ Files installed to $INSTALL_DIR"

echo ""

# ==================== NPM Dependencies ====================
echo "📦 Installing Node.js dependencies..."

cd "$INSTALL_DIR"
sudo -u torbox npm ci --production --quiet

echo "✓ Dependencies installed"
echo ""

# ==================== Configuration ====================
echo "⚙️  Setting up configuration..."

CONFIG_DIR="/etc/torbox-proxy"
mkdir -p "$CONFIG_DIR"
chmod 755 "$CONFIG_DIR"

if [ ! -f "$CONFIG_DIR/env" ]; then
    cp env.example "$CONFIG_DIR/env"
    chmod 600 "$CONFIG_DIR/env"
    chown root:root "$CONFIG_DIR/env"
    echo "✓ Created configuration file: $CONFIG_DIR/env"
    echo "⚠️  YOU MUST EDIT THIS FILE WITH YOUR CREDENTIALS!"
else
    echo "✓ Configuration file already exists: $CONFIG_DIR/env"
fi

echo ""

# ==================== Initialize Data Files ====================
echo "📝 Initializing data files..."

cd "$INSTALL_DIR"
if [ ! -f "rename-map.json" ]; then
    sudo -u torbox bash -c 'echo "{}" > rename-map.json'
    echo "✓ Created rename-map.json"
fi

if [ ! -f "manual-overrides.json" ]; then
    sudo -u torbox bash -c 'echo "{}" > manual-overrides.json'
    echo "✓ Created manual-overrides.json"
fi

echo ""

# ==================== Systemd Services ====================
echo "🔧 Installing systemd services..."

cp torbox-proxy.service /etc/systemd/system/
cp torbox-scanner.service /etc/systemd/system/
cp torbox-scanner.timer /etc/systemd/system/

systemctl daemon-reload

echo "✓ Systemd services installed"
echo ""

# ==================== Firewall ====================
echo "🔥 Configuring firewall..."

if command -v ufw &> /dev/null; then
    ufw allow 8080/tcp
    echo "✓ UFW: Allowed port 8080/tcp"
elif command -v firewall-cmd &> /dev/null; then
    firewall-cmd --permanent --add-port=8080/tcp
    firewall-cmd --reload
    echo "✓ firewalld: Allowed port 8080/tcp"
else
    echo "⚠️  No firewall detected (ufw/firewalld)"
    echo "   You may need to manually open port 8080"
fi

echo ""

# ==================== Completion ====================
echo "✅ Installation complete!"
echo ""
echo "📝 Next steps:"
echo ""
echo "1. Edit configuration with your credentials:"
echo "   sudo nano $CONFIG_DIR/env"
echo ""
echo "   Required settings:"
echo "   - TORBOX_USER (your TorBox email)"
echo "   - TORBOX_PASS (your TorBox password)"
echo "   - TMDB_API_KEY (get from https://www.themoviedb.org/settings/api)"
echo ""
echo "2. Start the proxy server:"
echo "   sudo systemctl start torbox-proxy"
echo "   sudo systemctl enable torbox-proxy"
echo ""
echo "3. (Optional) Enable automatic scanning:"
echo "   sudo systemctl start torbox-scanner.timer"
echo "   sudo systemctl enable torbox-scanner.timer"
echo ""
echo "4. Check status:"
echo "   sudo systemctl status torbox-proxy"
echo "   sudo journalctl -u torbox-proxy -f"
echo ""
echo "5. Manual scan (if needed):"
echo "   cd $INSTALL_DIR && sudo -u torbox node scanner.js"
echo ""
echo "6. Point Infuse to: http://YOUR_SERVER_IP:8080"
echo ""
echo "📚 For more information, see README.md"
echo ""
