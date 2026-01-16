# TorBox WebDAV Proxy

Transparent WebDAV proxy server for TorBox with automatic metadata-based file renaming. Perfect for use with Infuse on Apple TV.

## Features

- 🎯 **Transparent Proxy** - Streams directly from TorBox, no local storage needed
- 🤖 **Automatic Renaming** - Uses AniList (anime) and TMDB (movies/TV) APIs for metadata
- 🔄 **Periodic Scanning** - Detects new files automatically
- ⚡ **Hot Reload** - Updates mappings without restart
- 🎨 **Manual Overrides** - Fine-tune problematic filenames
- 🔒 **Secure** - Systemd hardening, credential isolation

## How It Works

1. **Proxy Layer**: Intercepts WebDAV PROPFIND requests (directory listings) and rewrites filenames in XML responses
2. **Scanner**: Parses filenames, queries metadata APIs, generates proper Infuse-compatible names
3. **Mapping**: Maintains bidirectional mapping between real TorBox paths and virtual paths
4. **Streaming**: File GET requests are transparently proxied to TorBox with path translation

**Result**: Infuse sees `Frieren: Beyond Journey's End (2023)/Season 01/Frieren - S01E01.mkv` while TorBox has `[SubsPlease] Frieren - 01 (1080p) [ABC123].mkv`

## Requirements

- **Linux server** with systemd (Ubuntu/Debian recommended)
- **Node.js 18+**
- **TorBox account** with WebDAV access
- **TMDB API key** (free from https://www.themoviedb.org/settings/api)

## Quick Start

### 1. Clone or Download

```bash
git clone <repository-url>
cd torbox-proxy
```

### 2. Install

```bash
chmod +x install.sh
sudo ./install.sh
```

### 3. Configure

Edit `/etc/torbox-proxy/env`:

```bash
sudo nano /etc/torbox-proxy/env
```

Required settings:
```bash
TORBOX_USER=your-email@example.com
TORBOX_PASS=your-torbox-password
TMDB_API_KEY=your_tmdb_api_key
```

### 4. Start Services

```bash
# Start proxy server
sudo systemctl start torbox-proxy
sudo systemctl enable torbox-proxy

# Enable automatic scanning (optional but recommended)
sudo systemctl start torbox-scanner.timer
sudo systemctl enable torbox-scanner.timer

# Check status
sudo systemctl status torbox-proxy
```

### 5. Connect Infuse

On your Apple TV in Infuse:
1. Add Network Share
2. Type: **WebDAV**
3. Address: `http://YOUR_SERVER_IP:8080`
4. Username: (same as TorBox)
5. Password: (same as TorBox)

## Usage

### View Logs

```bash
# Real-time proxy logs
sudo journalctl -u torbox-proxy -f

# Scanner logs
sudo journalctl -u torbox-scanner -f
```

### Manual Scan

```bash
cd /opt/torbox-proxy
sudo -u torbox node scanner.js
```

### Trigger Scan via API

```bash
curl -X POST http://localhost:8080/api/rescan
```

### Health Check

```bash
curl http://localhost:8080/health
```

### Manual Overrides

Edit `/opt/torbox-proxy/manual-overrides.json`:

```json
{
  "/Anime/[Weird] Show.mkv": "/Anime/Correct Show Name/Correct Show Name - S01E01.mkv"
}
```

Proxy automatically reloads when files change.

## Configuration

All settings in `/etc/torbox-proxy/env`:

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `TORBOX_URL` | No | `https://webdav.torbox.app` | TorBox WebDAV URL |
| `TORBOX_USER` | **Yes** | - | Your TorBox email |
| `TORBOX_PASS` | **Yes** | - | Your TorBox password |
| `TMDB_API_KEY` | **Yes** | - | TMDB API key |
| `PORT` | No | `8080` | Proxy server port |
| `HOST` | No | `0.0.0.0` | Bind address |
| `AUTO_SCAN` | No | `true` | Enable periodic scanning |
| `SCAN_INTERVAL` | No | `600000` | Scan interval (ms) |

## File Naming Conventions

### Anime
- Input: `[SubsPlease] Frieren - 01 (1080p).mkv`
- Output: `Frieren: Beyond Journey's End (2023)/Season 01/Frieren: Beyond Journey's End - S01E01.mkv`

### TV Shows
- Input: `Breaking.Bad.S01E01.1080p.mkv`
- Output: `Breaking Bad (2008)/Season 01/Breaking Bad - S01E01.mkv`

### Movies
- Input: `Inception.2010.1080p.mkv`
- Output: `Inception (2010)/Inception (2010).mkv`

## Troubleshooting

### Proxy won't start

```bash
# Check logs
sudo journalctl -u torbox-proxy -n 50

# Verify config
sudo cat /etc/torbox-proxy/env

# Test TorBox connection
curl -I https://webdav.torbox.app -u "user:pass"
```

### Files not renamed

```bash
# Run manual scan
cd /opt/torbox-proxy
sudo -u torbox node scanner.js

# Check rename-map.json
cat /opt/torbox-proxy/rename-map.json

# Verify TMDB API key
curl "https://api.themoviedb.org/3/search/movie?api_key=YOUR_KEY&query=inception"
```

### Infuse can't connect

```bash
# Check if proxy is listening
sudo netstat -tlnp | grep 8080

# Test from another machine
curl http://YOUR_SERVER_IP:8080/health

# Check firewall
sudo ufw status
```

## Performance

- **Memory**: ~50MB base + ~1KB per mapped file
- **Latency**: +10-30ms for directory listings, 0ms for file streaming
- **Scalability**: Tested with 10,000 files
- **Rate Limits**: 1s for AniList, 250ms for TMDB (automatic retry)

## Architecture

```
Infuse → [Proxy Server] → TorBox WebDAV
           ↓
    [rename-map.json] ← [Scanner] → AniList/TMDB APIs
           ↓
  [manual-overrides.json]
```

### Components

1. **proxy-server.js** - Main server, handles WebDAV interception and streaming
2. **scanner.js** - Metadata lookup and mapping generation
3. **rename-map.json** - Generated filename mappings
4. **manual-overrides.json** - User-defined overrides

## Security

- Runs as dedicated `torbox` user (non-root)
- Systemd hardening (NoNewPrivileges, PrivateTmp, etc.)
- Credentials stored in root-owned `/etc/torbox-proxy/env` (mode 600)
- No sensitive data in logs

## API Endpoints

- `GET /health` - Health check and stats
- `POST /api/rescan` - Trigger manual scan
- `PROPFIND /*` - WebDAV directory listing (intercepted)
- `GET /*` - File streaming (proxied to TorBox)

## Uninstall

```bash
# Stop services
sudo systemctl stop torbox-proxy torbox-scanner.timer
sudo systemctl disable torbox-proxy torbox-scanner.timer

# Remove files
sudo rm /etc/systemd/system/torbox-*
sudo rm -rf /opt/torbox-proxy
sudo rm -rf /etc/torbox-proxy

# Remove user
sudo userdel torbox

# Reload systemd
sudo systemctl daemon-reload
```

## Contributing

Issues and pull requests welcome!

## License

MIT

## Credits

- [Anitomy](https://github.com/nevermnd/anitomy-js) - Anime filename parser
- [AniList](https://anilist.co) - Anime metadata
- [TMDB](https://www.themoviedb.org) - Movie/TV metadata
- [Infuse](https://firecore.com/infuse) - Media player

## Support

For issues, please check:
1. Logs: `sudo journalctl -u torbox-proxy -f`
2. Configuration: `/etc/torbox-proxy/env`
3. Mapping file: `/opt/torbox-proxy/rename-map.json`
4. GitHub Issues

## Changelog

### v1.0.0
- Initial release
- Multi-database support (AniList + TMDB)
- Automatic periodic scanning
- Hot reload support
- Systemd integration
