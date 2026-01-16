require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

// ==================== Configuration ====================
const CONFIG = {
  torbox: {
    url: process.env.TORBOX_URL || 'https://webdav.torbox.app',
    user: process.env.TORBOX_USER,
    pass: process.env.TORBOX_PASS
  },
  files: {
    renameMap: './rename-map.json',
    manualOverrides: './manual-overrides.json',
    scanState: './scan-state.json',
    needsReview: './needs-review.json'
  }
};

// ==================== GuessIt Wrapper ====================
/**
 * Parse filename using guessit Python library
 * Combines folder name + filename for better accuracy
 */
async function parseWithGuessit(folderName, filename) {
  return new Promise((resolve, reject) => {
    // Clean the combined path for parsing
    // Format: "Folder Name/filename.mkv"
    const combinedPath = `${folderName}/${filename}`;
    
    const guessit = spawn('python3', ['-m', 'guessit', '--json', combinedPath]);
    
    let stdout = '';
    let stderr = '';
    
    guessit.stdout.on('data', (data) => {
      stdout += data.toString();
    });
    
    guessit.stderr.on('data', (data) => {
      stderr += data.toString();
    });
    
    guessit.on('close', (code) => {
      if (code !== 0) {
        return reject(new Error(`guessit failed: ${stderr}`));
      }
      
      try {
        const parsed = JSON.parse(stdout);
        resolve(parsed);
      } catch (error) {
        reject(new Error(`Failed to parse guessit output: ${error.message}`));
      }
    });
  });
}

// ==================== Infuse Filename Formatter ====================
/**
 * Format filename according to Infuse metadata naming conventions
 * See: https://support.firecore.com/hc/en-us/articles/215090947-Metadata-101
 * 
 * Flat Directory Structure:
 * All files in root directory with format:
 * - TV: "Show Name (Year) - S01E02.ext"
 * - Movie: "Movie Name (Year).ext"
 */
function formatForInfuse(guessitData, originalFilename) {
  const type = guessitData.type || 'movie';
  const title = guessitData.title || 'Unknown';
  const year = guessitData.year;
  const season = guessitData.season;
  const episode = guessitData.episode;
  
  // Get file extension
  const ext = path.extname(originalFilename) || '.mkv';
  
  // Remove illegal characters from title
  const cleanTitle = sanitizeFilename(title);
  
  if (type === 'episode') {
    // TV Show Episode: "Show Name (Year) - S01E02.ext"
    // Flat structure - all episodes in root directory
    if (episode !== undefined) {
      // Default to season 1 if not specified (common for anime)
      const seasonNum = season !== undefined ? season : 1;
      const seasonPadded = String(seasonNum).padStart(2, '0');
      const episodePadded = String(episode).padStart(2, '0');
      const yearStr = year ? ` (${year})` : '';
      
      return `${cleanTitle}${yearStr} - S${seasonPadded}E${episodePadded}${ext}`;
    }
  }
  
  // Movie: "Movie Name (Year).ext"
  const yearStr = year ? ` (${year})` : '';
  return `${cleanTitle}${yearStr}${ext}`;
}

/**
 * Sanitize filename - remove illegal characters for WebDAV/file systems
 * Illegal characters: " \ / : | < > * ?
 */
function sanitizeFilename(name) {
  // Handle non-string values
  if (!name || typeof name !== 'string') {
    return 'Unknown';
  }
  
  return name
    .replace(/["\\/:|\<\>\*\?]/g, '') // Remove illegal chars
    .replace(/\s+/g, ' ') // Normalize whitespace
    .trim();
}

// ==================== State Management ====================
function loadScanState() {
  try {
    if (fs.existsSync(CONFIG.files.scanState)) {
      return JSON.parse(fs.readFileSync(CONFIG.files.scanState, 'utf8'));
    }
  } catch (error) {
    console.error('⚠️  Failed to load scan state:', error.message);
  }
  return { folders: {}, files: {}, lastScan: null };
}

function saveScanState(state) {
  try {
    const temp = `${CONFIG.files.scanState}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(state, null, 2));
    fs.renameSync(temp, CONFIG.files.scanState);
  } catch (error) {
    console.error('⚠️  Failed to save scan state:', error.message);
  }
}

function loadNeedsReview() {
  try {
    if (fs.existsSync(CONFIG.files.needsReview)) {
      return JSON.parse(fs.readFileSync(CONFIG.files.needsReview, 'utf8'));
    }
  } catch (error) {
    console.error('⚠️  Failed to load needs-review:', error.message);
  }
  return {};
}

function saveNeedsReview(needsReview) {
  try {
    const temp = `${CONFIG.files.needsReview}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(needsReview, null, 2));
    fs.renameSync(temp, CONFIG.files.needsReview);
  } catch (error) {
    console.error('⚠️  Failed to save needs-review:', error.message);
  }
}

// ==================== File Processing ====================
async function processFile(filePath, needsReview = {}) {
  const filename = path.basename(filePath);
  const folderName = path.basename(path.dirname(filePath));
  
  // Only process video files
  if (!filename.match(/\.(mkv|mp4|avi|m4v)$/i)) {
    return null;
  }

  console.log(`\n  📄 ${filename}`);
  console.log(`  📁 Folder: ${folderName}`);
  
  try {
    // Parse with guessit using folder + filename
    const guessitData = await parseWithGuessit(folderName, filename);
    
    console.log(`    📋 Type: ${guessitData.type || 'movie'}`);
    console.log(`    📝 Title: ${guessitData.title}`);
    if (guessitData.year) console.log(`    📅 Year: ${guessitData.year}`);
    if (guessitData.season) console.log(`    🔢 Season: ${guessitData.season}`);
    if (guessitData.episode) console.log(`    🔢 Episode: ${guessitData.episode}`);
    
    // Format filename for Infuse (nested structure with clean names)
    const virtualFilename = formatForInfuse(guessitData, filename);
    
    // Keep file in its original folder but with clean name
    // Extract folder path from real path
    const folderPath = path.dirname(filePath);
    const virtualPath = `${folderPath}/${virtualFilename}`;
    
    console.log(`    ✅ → ${virtualFilename}`);
    
    // Remove from needs-review if it was there
    if (needsReview[filePath]) {
      delete needsReview[filePath];
    }
    
    return {
      realPath: filePath,
      virtualPath,
      guessitData
    };
    
  } catch (error) {
    console.log(`    ⚠️  Parsing failed: ${error.message}`);
    
    // Log to needs-review
    needsReview[filePath] = {
      filename,
      folder: folderName,
      error: error.message,
      timestamp: new Date().toISOString()
    };
    
    return null;
  }
}

// ==================== Mapping Generator ====================
async function autoGenerateRenameMappings(torboxFiles, existingMappings = {}) {
  const renameMap = { ...existingMappings };
  const needsReview = loadNeedsReview();
  
  console.log(`\n🎬 Processing ${torboxFiles.length} files with guessit...`);
  
  let processed = 0;
  let matched = 0;
  
  for (const filePath of torboxFiles) {
    try {
      const result = await processFile(filePath, needsReview);
      if (result) {
        renameMap[result.realPath] = result.virtualPath;
        matched++;
      }
      processed++;
      
      // Progress indicator
      if (processed % 10 === 0) {
        console.log(`\n  📊 Progress: ${processed}/${torboxFiles.length} (${matched} matched)`);
      }
    } catch (error) {
      console.error(`\n  ❌ Error processing ${path.basename(filePath)}: ${error.message}`);
    }
  }
  
  console.log(`\n✅ Processed ${processed} files, matched ${matched}`);
  
  // Save needs-review
  const reviewCount = Object.keys(needsReview).length;
  if (reviewCount > 0) {
    saveNeedsReview(needsReview);
    console.log(`⚠️  ${reviewCount} files need manual review (see needs-review.json)`);
  }
  
  return renameMap;
}

// ==================== TorBox Scanner ====================
async function scanTorBoxFiles(previousState = null) {
  if (!CONFIG.torbox.user || !CONFIG.torbox.pass) {
    throw new Error('TORBOX_USER and TORBOX_PASS environment variables required');
  }

  const auth = Buffer.from(`${CONFIG.torbox.user}:${CONFIG.torbox.pass}`).toString('base64');
  const state = previousState || { folders: {}, files: {} };
  const newFiles = [];
  const unchangedFiles = [];
  
  // Step 1: Get all folders at root level
  console.log('  📁 Scanning root folders...');
  const rootResponse = await fetch(`${CONFIG.torbox.url}/`, {
    method: 'PROPFIND',
    headers: {
      'Authorization': `Basic ${auth}`,
      'Depth': '1'
    }
  });

  if (!rootResponse.ok) {
    throw new Error(`TorBox scan failed: ${rootResponse.status} ${rootResponse.statusText}`);
  }

  const rootXml = await rootResponse.text();
  
  // Extract folders with timestamps
  const folderPattern = /<D:response>[\s\S]*?<D:href>([^<]+\/)<\/D:href>[\s\S]*?<D:getlastmodified>([^<]+)<\/D:getlastmodified>/g;
  const folders = [];
  let match;
  
  while ((match = folderPattern.exec(rootXml)) !== null) {
    const folderPath = decodeURIComponent(match[1]);
    const lastModified = match[2];
    
    if (folderPath !== '/') {
      folders.push({ path: folderPath, lastModified });
    }
  }
  
  console.log(`  📂 Found ${folders.length} folders`);
  
  // Step 2: Scan each folder for video files
  for (const folder of folders) {
    try {
      const previousModified = state.folders[folder.path];
      const hasChanged = !previousModified || previousModified !== folder.lastModified;
      
      // Update folder timestamp in state
      state.folders[folder.path] = folder.lastModified;
      
      if (!hasChanged) {
        // Folder unchanged, collect files from previous state
        const folderFiles = Object.keys(state.files).filter(f => f.startsWith(folder.path));
        unchangedFiles.push(...folderFiles);
        console.log(`  ⏭️  Skipping unchanged folder: ${path.basename(folder.path)} (${folderFiles.length} files)`);
        continue;
      }
      
      console.log(`  🔄 Scanning ${hasChanged && previousModified ? 'modified' : 'new'} folder: ${path.basename(folder.path)}`);
      
      const folderResponse = await fetch(`${CONFIG.torbox.url}${encodeURI(folder.path)}`, {
        method: 'PROPFIND',
        headers: {
          'Authorization': `Basic ${auth}`,
          'Depth': '1'
        }
      });
      
      if (!folderResponse.ok) continue;
      
      const folderXml = await folderResponse.text();
      
      // Find file entries (without <D:collection>)
      const responses = folderXml.split('<D:response>');
      for (const response of responses) {
        if (!response.includes('</D:response>')) continue;
        if (response.includes('<D:collection>')) continue;
        
        // Extract href with video extension
        const hrefMatch = response.match(/<D:href>([^<]+\.(mkv|mp4|avi|m4v))<\/D:href>/i);
        if (hrefMatch) {
          const filePath = decodeURIComponent(hrefMatch[1]);
          newFiles.push(filePath);
          state.files[filePath] = { lastModified: folder.lastModified };
        }
      }
    } catch (error) {
      console.error(`    ⚠️  Error scanning ${folder.path}: ${error.message}`);
    }
  }
  
  console.log(`  🎬 Found ${newFiles.length} new/modified files, ${unchangedFiles.length} unchanged`);
  
  return { newFiles, unchangedFiles, state };
}

// ==================== Main Execution ====================
async function main() {
  console.log('🔍 TorBox WebDAV Scanner (guessit-based)');
  console.log('📋 Format: Flat directory structure for Infuse\n');
  
  try {
    // Load previous scan state
    const previousState = loadScanState();
    const isFirstScan = !previousState.lastScan;
    
    if (isFirstScan) {
      console.log('🆕 First scan - processing all files');
    } else {
      console.log(`🔄 Incremental scan (last scan: ${new Date(previousState.lastScan).toLocaleString()})`);
    }
    
    // Scan with state tracking
    const { newFiles, unchangedFiles, state } = await scanTorBoxFiles(previousState);
    
    console.log(`📁 Total: ${newFiles.length + unchangedFiles.length} files`);
    console.log(`   • ${newFiles.length} new/modified`);
    console.log(`   • ${unchangedFiles.length} unchanged\n`);

    // Load existing mappings for unchanged files
    let existingMap = {};
    try {
      if (fs.existsSync(CONFIG.files.renameMap)) {
        const fullMap = JSON.parse(fs.readFileSync(CONFIG.files.renameMap, 'utf8'));
        unchangedFiles.forEach(file => {
          if (fullMap[file]) {
            existingMap[file] = fullMap[file];
          }
        });
        console.log(`♻️  Reusing ${Object.keys(existingMap).length} existing mappings`);
      }
    } catch (error) {
      console.log('⚠️  Could not load existing mappings');
    }
    
    // Process only new/modified files with guessit
    const renameMap = await autoGenerateRenameMappings(newFiles, existingMap);

    // Load manual overrides
    let manualMap = {};
    try {
      if (fs.existsSync(CONFIG.files.manualOverrides)) {
        manualMap = JSON.parse(fs.readFileSync(CONFIG.files.manualOverrides, 'utf8'));
        console.log(`\n📝 Loaded ${Object.keys(manualMap).length} manual overrides`);
      }
    } catch (error) {
      console.log('\n📝 No manual overrides found');
    }

    // Merge (manual overrides take precedence)
    const finalMap = { ...renameMap, ...manualMap };

    // Atomic write
    const temp = `${CONFIG.files.renameMap}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(finalMap, null, 2));
    fs.renameSync(temp, CONFIG.files.renameMap);
    
    // Update scan state
    state.lastScan = new Date().toISOString();
    saveScanState(state);
    
    console.log(`\n✅ Generated ${Object.keys(finalMap).length} total mappings`);
    console.log(`💾 Saved to ${CONFIG.files.renameMap}`);
    console.log(`💾 Saved state for next incremental scan\n`);
    
  } catch (error) {
    console.error('❌ Fatal error:', error.message);
    process.exit(1);
  }
}

// Run if called directly
if (require.main === module) {
  main();
}

module.exports = { autoGenerateRenameMappings, scanTorBoxFiles };
