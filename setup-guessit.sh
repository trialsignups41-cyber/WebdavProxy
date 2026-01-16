#!/bin/bash
# Quick Start Guide for TorBox WebDAV Proxy (Guessit)

echo "🚀 TorBox WebDAV Proxy - Guessit Edition"
echo "=========================================="
echo ""

# Check Python
echo "1️⃣  Checking Python..."
if ! command -v python3 &> /dev/null; then
    echo "❌ Python 3 not found. Please install Python 3.x"
    exit 1
fi
echo "✅ Python $(python3 --version | cut -d' ' -f2) found"

# Check/Install guessit
echo ""
echo "2️⃣  Checking guessit..."
if python3 -m pip show guessit &> /dev/null; then
    echo "✅ guessit already installed"
else
    echo "📦 Installing guessit..."
    python3 -m pip install --user guessit
fi

# Check Node
echo ""
echo "3️⃣  Checking Node.js..."
if ! command -v node &> /dev/null; then
    echo "❌ Node.js not found. Please install Node.js 18+"
    exit 1
fi
echo "✅ Node $(node --version) found"

# Install npm packages
echo ""
echo "4️⃣  Installing Node dependencies..."
npm install

# Check .env file
echo ""
echo "5️⃣  Checking configuration..."
if [ ! -f .env ]; then
    if [ -f env.example ]; then
        cp env.example .env
        echo "📝 Created .env from env.example"
        echo "⚠️  Please edit .env with your TorBox credentials"
    else
        echo "⚠️  No .env file found. Creating template..."
        cat > .env << 'EOF'
# TorBox Credentials
TORBOX_URL=https://webdav.torbox.app
TORBOX_USER=your-email@example.com
TORBOX_PASS=your-password

# Server Configuration
PORT=8080
HOST=0.0.0.0

# Scanning
AUTO_SCAN=true
SCAN_INTERVAL=600000
EOF
        echo "📝 Created .env template"
        echo "⚠️  Please edit .env with your TorBox credentials"
    fi
else
    echo "✅ .env file exists"
fi

# Run tests
echo ""
echo "6️⃣  Running tests..."
node test-scanner.js

if [ $? -eq 0 ]; then
    echo ""
    echo "✅ Setup complete!"
    echo ""
    echo "📋 Next steps:"
    echo "   1. Edit .env with your TorBox credentials"
    echo "   2. Run manual scan: node scanner-guessit.js"
    echo "   3. Start proxy: node proxy-server.js"
    echo "   4. Configure Infuse to use: http://YOUR_SERVER:8080"
    echo ""
    echo "📚 Documentation:"
    echo "   • GUESSIT-README.md - Detailed guessit implementation guide"
    echo "   • README.md - General proxy documentation"
    echo ""
else
    echo ""
    echo "⚠️  Tests failed. Please check the output above."
    exit 1
fi
