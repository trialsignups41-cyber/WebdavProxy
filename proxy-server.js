require('dotenv').config();
const express = require('express');
const { createProxyMiddleware } = require('http-proxy-middleware');
const { XMLParser, XMLBuilder } = require('fast-xml-parser');
const fs = require('fs');
const path = require('path');
const { autoGenerateRenameMappings, scanTorBoxFiles } = require('./scanner-guessit');

const app = express();

// ==================== Configuration ====================
const CONFIG = {
  torbox: {
    url: process.env.TORBOX_URL || 'https://webdav.torbox.app',
    user: process.env.TORBOX_USER,
    pass: process.env.TORBOX_PASS
  },
  server: {
    port: parseInt(process.env.PORT) || 8080,
    host: process.env.HOST || '0.0.0.0'
  },
  files: {
    renameMap: './rename-map.json',
    manualOverrides: './manual-overrides.json'
  },
  scan: {
    enabled: process.env.AUTO_SCAN !== 'false',
    interval: parseInt(process.env.SCAN_INTERVAL) || 10 * 60 * 1000, // 10 minutes
    initialDelay: 30000 // 30 seconds
  }
};

// Validate required config
if (!CONFIG.torbox.user || !CONFIG.torbox.pass) {
  console.error('❌ Error: TORBOX_USER and TORBOX_PASS environment variables required');
  process.exit(1);
}

// ==================== State Management ====================
let renameMapCache = { forward: {}, reverse: {} };
let lastModified = 0;
let isScanning = false;

// ==================== XML Parsers ====================
const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  trimValues: false
});

const xmlBuilder = new XMLBuilder({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  format: true,
  suppressEmptyNode: true
});

// ==================== Mapping Loader ====================
function loadMappings() {
  try {
    // Check if file exists and has been modified
    if (!fs.existsSync(CONFIG.files.renameMap)) {
      console.log('📝 No rename-map.json found, will create on first scan');
      return;
    }

    const stats = fs.statSync(CONFIG.files.renameMap);
    
    // Skip if file unchanged
    if (stats.mtimeMs <= lastModified) return;
    
    const data = JSON.parse(fs.readFileSync(CONFIG.files.renameMap, 'utf8'));
    
    // Build reverse map for O(1) lookups
    const forward = data;
    const reverse = {};
    
    Object.entries(data).forEach(([real, virtual]) => {
      reverse[virtual] = real;
    });
    
    // Atomic swap
    renameMapCache = { forward, reverse };
    lastModified = stats.mtimeMs;
    
    console.log(`✅ Loaded ${Object.keys(forward).length} mappings`);
  } catch (error) {
    console.error('⚠️  Mapping load error:', error.message);
  }
}

// Watch file for changes (debounced)
let reloadTimer;
if (fs.existsSync(CONFIG.files.renameMap)) {
  fs.watch(CONFIG.files.renameMap, () => {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(loadMappings, 500);
  });
}

// ==================== Path Translation ====================
function getVirtualPath(realPath) {
  return renameMapCache.forward[realPath] || realPath;
}

function getRealPath(virtualPath) {
  return renameMapCache.reverse[virtualPath] || virtualPath;
}

// ==================== PROPFIND Interceptor ====================
app.use(async (req, res, next) => {
  if (req.method !== 'PROPFIND') return next();
  
  try {
    // Forward request to TorBox
    const response = await fetch(`${CONFIG.torbox.url}${req.path}`, {
      method: 'PROPFIND',
      headers: {
        'Authorization': `Basic ${Buffer.from(
          `${CONFIG.torbox.user}:${CONFIG.torbox.pass}`
        ).toString('base64')}`,
        'Depth': req.headers.depth || '1',
        'Content-Type': 'application/xml'
      }
    });
    
    if (!response.ok) {
      console.error(`TorBox PROPFIND error: ${response.status}`);
      return res.status(response.status).send('TorBox error');
    }
    
    const xmlText = await response.text();
    const parsed = xmlParser.parse(xmlText);
    
    // Rewrite paths in multistatus response (handle both D: and d: prefixes)
    const multistatus = parsed['D:multistatus'] || parsed['d:multistatus'];
    if (multistatus && (multistatus['D:response'] || multistatus['d:response'])) {
      let responses = multistatus['D:response'] || multistatus['d:response'];
      
      // Ensure responses is an array
      if (!Array.isArray(responses)) {
        responses = [responses];
      }
      
      responses.forEach(resp => {
        const href = resp['D:href'] || resp['d:href'];
        if (!href) return;
        
        const decoded = decodeURIComponent(href);
        const mapped = getVirtualPath(decoded);
        
        if (mapped !== decoded) {
          console.log(`🔍 RENAME: "${path.basename(decoded)}" → "${path.basename(mapped)}"`);
         
          if (resp['D:href']) {
            resp['D:href'] = encodeURI(mapped);
          } else {
            resp['d:href'] = encodeURI(mapped);
          }
          
          // Update displayname
          const propstat = resp['D:propstat'] || resp['d:propstat'];
          if (propstat) {
            const propstatArray = Array.isArray(propstat) ? propstat : [propstat];
            propstatArray.forEach(ps => {
              const prop = ps['D:prop'] || ps['d:prop'];
              if (prop) {
                const displaynameKey = prop['D:displayname'] ? 'D:displayname' : 'd:displayname';
                if (prop[displaynameKey]) {
                  prop[displaynameKey] = path.basename(mapped);
                }
              }
            });
          }
        }
      });
    }
    
    // Send modified XML
    const modified = xmlBuilder.build(parsed);
    res.set('Content-Type', 'application/xml; charset=utf-8');
    res.status(response.status);
    res.send(modified);
    
  } catch (error) {
    console.error('PROPFIND error:', error.message);
    res.status(500).send('Directory listing failed');
  }
});

// ==================== File Request Proxy ====================
app.use('/', createProxyMiddleware({
  target: CONFIG.torbox.url,
  changeOrigin: true,
  
  // Translate virtual → real path
  pathRewrite: (reqPath) => {
    const decoded = decodeURIComponent(reqPath);
    const realPath = getRealPath(decoded);
    if (realPath !== decoded) {
      console.log(`🔄 ${path.basename(decoded)} → ${path.basename(realPath)}`);
    }
    return realPath;
  },
  
  // Add auth header
  onProxyReq: (proxyReq) => {
    proxyReq.setHeader(
      'Authorization',
      `Basic ${Buffer.from(`${CONFIG.torbox.user}:${CONFIG.torbox.pass}`).toString('base64')}`
    );
  },
  
  // Stream without buffering
  selfHandleResponse: false,
  
  // Error handling
  onError: (err, req, res) => {
    console.error('Proxy error:', err.message);
    if (!res.headersSent) {
      res.status(502).send('Upstream error');
    }
  }
}));

// ==================== Periodic Scanning ====================
async function periodicScan() {
  if (isScanning) {
    console.log('⏭️  Scan already in progress, skipping...');
    return;
  }
  
  isScanning = true;
  console.log('\n🔄 Running periodic scan...');
  
  try {
    // Load previous scan state
    const previousState = loadScanState();
    
    // Scan with state tracking
    const { newFiles, unchangedFiles, state } = await scanTorBoxFiles(previousState);
    console.log(`📁 Found ${newFiles.length} new/modified files, ${unchangedFiles.length} unchanged`);
    
    // Load existing mappings for unchanged files
    let existingMap = {};
    try {
      if (fs.existsSync(CONFIG.files.renameMap)) {
        const fullMap = JSON.parse(fs.readFileSync(CONFIG.files.renameMap, 'utf8'));
        unchangedFiles.forEach(file => {
          if (fullMap[file]) existingMap[file] = fullMap[file];
        });
      }
    } catch (error) {
      console.error('⚠️  Could not load existing mappings:', error.message);
    }
    
    // Process only new/modified files
    const newMappings = await autoGenerateRenameMappings(newFiles, existingMap);
    
    // Load manual overrides
    let manualMap = {};
    try {
      if (fs.existsSync(CONFIG.files.manualOverrides)) {
        manualMap = JSON.parse(fs.readFileSync(CONFIG.files.manualOverrides, 'utf8'));
        console.log(`📝 Loaded ${Object.keys(manualMap).length} manual overrides`);
      }
    } catch (error) {
      console.error('⚠️  Failed to load manual overrides:', error.message);
    }
    
    // Merge (manual overrides take precedence)
    const finalMap = { ...newMappings, ...manualMap };
    
    // Atomic write (write to temp, then rename)
    const temp = `${CONFIG.files.renameMap}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(finalMap, null, 2));
    fs.renameSync(temp, CONFIG.files.renameMap);
    
    // Update scan state
    state.lastScan = new Date().toISOString();
    saveScanState(state);
    
    console.log(`✅ Saved ${Object.keys(finalMap).length} total mappings\n`);
  } catch (error) {
    console.error('❌ Scan error:', error.message);
  } finally {
    isScanning = false;
  }
}

// Helper functions for state management
function loadScanState() {
  try {
    if (fs.existsSync('./scan-state.json')) {
      return JSON.parse(fs.readFileSync('./scan-state.json', 'utf8'));
    }
  } catch (error) {
    console.error('⚠️  Failed to load scan state:', error.message);
  }
  return { folders: {}, files: {}, lastScan: null };
}

function saveScanState(state) {
  try {
    const temp = './scan-state.json.tmp';
    fs.writeFileSync(temp, JSON.stringify(state, null, 2));
    fs.renameSync(temp, './scan-state.json');
  } catch (error) {
    console.error('⚠️  Failed to save scan state:', error.message);
  }
}

// ==================== API Endpoints ====================
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    mappings: Object.keys(renameMapCache.forward).length,
    uptime: Math.floor(process.uptime()),
    memory: process.memoryUsage(),
    scanning: isScanning
  });
});

app.get('/api/stats', (req, res) => {
  try {
    // Load scan state
    const state = loadScanState();
    
    // Count unchanged files
    const unchangedCount = Object.keys(state.files || {}).length;
    
    // Load needs-review count
    let needsReviewCount = 0;
    try {
      if (fs.existsSync('./needs-review.json')) {
        const needsReview = JSON.parse(fs.readFileSync('./needs-review.json', 'utf8'));
        needsReviewCount = Object.keys(needsReview).length;
      }
    } catch (error) {
      // Ignore
    }
    
    res.json({
      totalFiles: unchangedCount,
      totalMappings: Object.keys(renameMapCache.forward).length,
      unchangedSinceLastScan: unchangedCount,
      needsReviewCount,
      lastScanTime: state.lastScan || null,
      scanning: isScanning,
      uptime: Math.floor(process.uptime())
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/rescan', async (req, res) => {
  if (isScanning) {
    return res.json({ success: false, message: 'Scan already in progress' });
  }
  
  console.log('🔄 Manual rescan triggered');
  
  // Run async, don't wait
  periodicScan().catch(err => console.error('Rescan error:', err));
  
  res.json({ success: true, message: 'Rescan triggered' });
});

// ==================== Server Startup ====================
// Initial mapping load
loadMappings();

// Start periodic scanning if enabled
if (CONFIG.scan.enabled) {
  console.log(`⏱️  Periodic scanning enabled (every ${CONFIG.scan.interval / 60000} minutes)`);
  
  // Run initial scan after delay
  setTimeout(() => {
    periodicScan().catch(err => console.error('Initial scan error:', err));
  }, CONFIG.scan.initialDelay);
  
  // Schedule periodic scans
  setInterval(() => {
    periodicScan().catch(err => console.error('Periodic scan error:', err));
  }, CONFIG.scan.interval);
} else {
  console.log('⏸️  Periodic scanning disabled');
}

// Start server
app.listen(CONFIG.server.port, CONFIG.server.host, () => {
  console.log('\n🚀 TorBox WebDAV Proxy started');
  console.log(`📡 Listening on http://${CONFIG.server.host}:${CONFIG.server.port}`);
  console.log(`🎯 Target: ${CONFIG.torbox.url}`);
  console.log(`👤 User: ${CONFIG.torbox.user}`);
  console.log('\n💡 Point Infuse to this proxy URL\n');
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('\n👋 Shutting down gracefully...');
  process.exit(0);
});

process.on('SIGINT', () => {
  console.log('\n👋 Shutting down gracefully...');
  process.exit(0);
});
