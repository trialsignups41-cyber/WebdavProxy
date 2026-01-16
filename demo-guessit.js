#!/usr/bin/env node
/**
 * Interactive Demo - Shows how guessit scanner works
 * Run: node demo-guessit.js
 */

const { spawn } = require('child_process');
const path = require('path');

console.log('═══════════════════════════════════════════════════════════════');
console.log('🎬 TorBox WebDAV Proxy - Guessit Scanner Demo');
console.log('═══════════════════════════════════════════════════════════════\n');

// Demo test cases
const demos = [
  {
    title: '📺 TV Show Example',
    folder: 'Breaking Bad Season 1 1080p',
    file: 'Breaking.Bad.S01E01.Pilot.1080p.BluRay.x264.mkv',
    description: 'Standard TV show format'
  },
  {
    title: '🎌 Anime Example (with release group)',
    folder: '[SubsPlease] Frieren - Beyond Journeys End (01-28) (1080p)',
    file: '[SubsPlease] Frieren - 01 (1080p) [A1B2C3D4].mkv',
    description: 'Anime with release group tags'
  },
  {
    title: '🎬 Movie Example',
    folder: 'The Matrix Trilogy',
    file: 'The.Matrix.1999.2160p.UHD.BluRay.x265.mkv',
    description: 'Movie with year'
  },
  {
    title: '📺 Multi-Season Show',
    folder: 'Game of Thrones Complete',
    file: 'Game.of.Thrones.S05E08.1080p.mkv',
    description: 'Show with multiple seasons'
  },
  {
    title: '🎌 Anime (episode only)',
    folder: 'One Piece',
    file: 'One.Piece.E195.mkv',
    description: 'Long-running anime with episode number'
  }
];

function parseWithGuessit(folderName, filename) {
  return new Promise((resolve, reject) => {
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
        reject(new Error(`Failed to parse: ${error.message}`));
      }
    });
  });
}

function formatForInfuse(guessitData, originalFilename) {
  const type = guessitData.type || 'movie';
  const title = guessitData.title || 'Unknown';
  const year = guessitData.year;
  const season = guessitData.season;
  const episode = guessitData.episode;
  
  const ext = path.extname(originalFilename) || '.mkv';
  const cleanTitle = title.replace(/["\\/:|\<\>\*\?]/g, '').replace(/\s+/g, ' ').trim();
  
  if (type === 'episode') {
    if (episode !== undefined) {
      const seasonNum = season !== undefined ? season : 1;
      const seasonPadded = String(seasonNum).padStart(2, '0');
      const episodePadded = String(episode).padStart(2, '0');
      const yearStr = year ? ` (${year})` : '';
      
      return `${cleanTitle}${yearStr} - S${seasonPadded}E${episodePadded}${ext}`;
    }
  }
  
  const yearStr = year ? ` (${year})` : '';
  return `${cleanTitle}${yearStr}${ext}`;
}

function printBox(content, width = 70) {
  console.log('┌' + '─'.repeat(width) + '┐');
  console.log('│ ' + content.padEnd(width - 1) + '│');
  console.log('└' + '─'.repeat(width) + '┘');
}

async function runDemo() {
  for (let i = 0; i < demos.length; i++) {
    const demo = demos[i];
    
    console.log(`\n${demo.title}`);
    console.log('─'.repeat(70));
    console.log(`📝 ${demo.description}\n`);
    
    console.log('📁 Folder:');
    console.log(`   ${demo.folder}\n`);
    
    console.log('📄 Original Filename:');
    console.log(`   ${demo.file}\n`);
    
    try {
      // Parse with guessit
      console.log('🔍 Parsing with guessit...');
      const guessitData = await parseWithGuessit(demo.folder, demo.file);
      
      // Show extracted data
      console.log('\n📊 Extracted Data:');
      console.log(`   Title:   ${guessitData.title || 'N/A'}`);
      console.log(`   Type:    ${guessitData.type || 'N/A'}`);
      console.log(`   Year:    ${guessitData.year || 'N/A'}`);
      console.log(`   Season:  ${guessitData.season || 'N/A'}`);
      console.log(`   Episode: ${guessitData.episode || 'N/A'}`);
      
      // Format for Infuse
      const infuseName = formatForInfuse(guessitData, demo.file);
      
      console.log('\n✨ Infuse Virtual Name:');
      printBox(infuseName);
      
      console.log('\n💡 Mapping:');
      console.log(`   Real:    /${demo.folder}/${demo.file}`);
      console.log(`   Virtual: /${infuseName}`);
      
      console.log('\n✅ Result:');
      console.log('   • Clean, standardized filename');
      console.log('   • Infuse will auto-match metadata');
      console.log('   • File appears in flat root directory');
      
    } catch (error) {
      console.log(`\n❌ Error: ${error.message}`);
    }
    
    if (i < demos.length - 1) {
      console.log('\n' + '═'.repeat(70));
    }
  }
  
  console.log('\n\n═══════════════════════════════════════════════════════════════');
  console.log('📚 Key Takeaways');
  console.log('═══════════════════════════════════════════════════════════════');
  console.log('');
  console.log('1. 📁 Folder + Filename = Better Context');
  console.log('   Combining folder and filename gives guessit more information');
  console.log('   for accurate parsing.');
  console.log('');
  console.log('2. 🎯 Standardized Format');
  console.log('   TV:     "Show Name (Year) - S01E02.mkv"');
  console.log('   Movie:  "Movie Name (Year).mkv"');
  console.log('');
  console.log('3. 📊 Flat Directory Structure');
  console.log('   All files in root directory → faster Infuse scanning');
  console.log('');
  console.log('4. 🚀 No API Calls Needed');
  console.log('   Everything parsed locally with guessit → instant results');
  console.log('');
  console.log('═══════════════════════════════════════════════════════════════\n');
  
  console.log('🎬 Ready to scan your TorBox library?');
  console.log('');
  console.log('   node scanner-guessit.js');
  console.log('');
  console.log('   Then start the proxy:');
  console.log('');
  console.log('   node proxy-server.js');
  console.log('');
}

runDemo().catch(error => {
  console.error('❌ Demo error:', error);
  process.exit(1);
});
