#!/usr/bin/env node
/**
 * Test script for guessit-based scanner
 * Tests various filename formats for proper Infuse metadata naming
 */

const { spawn } = require('child_process');
const path = require('path');

// Test cases covering various formats
const testCases = [
  // TV Shows
  {
    folder: 'Breaking Bad',
    file: 'Breaking.Bad.S01E01.1080p.mkv',
    expected: 'Breaking Bad - S01E01.mkv'
  },
  {
    folder: 'The Office US (2005)',
    file: 'The.Office.US.2005.S02E05.720p.WEB-DL.mkv',
    expected: 'The Office US (2005) - S02E05.mkv'
  },
  {
    folder: '[SubsPlease] Frieren - 01 (1080p)',
    file: '[SubsPlease] Frieren - 01 (1080p) [ABC123].mkv',
    expected: /Frieren.*S01E01\.mkv/i
  },
  
  // Movies
  {
    folder: 'The Matrix (1999)',
    file: 'The.Matrix.1999.1080p.BluRay.mkv',
    expected: 'The Matrix (1999).mkv'
  },
  {
    folder: 'Inception',
    file: 'Inception.2010.2160p.UHD.mkv',
    expected: 'Inception (2010).mkv'
  },
  
  // Anime
  {
    folder: 'One Piece - Skypiea Arc',
    file: 'One.Piece.E195.mkv',
    expected: /One Piece.*S01E195\.mkv/i
  },
  {
    folder: 'Demon Slayer',
    file: 'Demon.Slayer.S01E13.mkv',
    expected: 'Demon Slayer - S01E13.mkv'
  }
];

async function testGuessit(folderName, filename) {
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
        reject(new Error(`Failed to parse guessit output: ${error.message}`));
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
  
  // Remove illegal characters
  const cleanTitle = title.replace(/["\\/:|\<\>\*\?]/g, '').replace(/\s+/g, ' ').trim();
  
  if (type === 'episode') {
    if (episode !== undefined) {
      // Default to season 1 if not specified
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

async function runTests() {
  console.log('🧪 Testing guessit-based scanner\n');
  console.log('=' .repeat(70));
  
  let passed = 0;
  let failed = 0;
  
  for (const test of testCases) {
    console.log(`\n📁 Folder: ${test.folder}`);
    console.log(`📄 File: ${test.file}`);
    
    try {
      const guessitData = await testGuessit(test.folder, test.file);
      const result = formatForInfuse(guessitData, test.file);
      
      console.log(`   Guessit: ${JSON.stringify(guessitData, null, 2).split('\n').join('\n   ')}`);
      console.log(`   Result: ${result}`);
      
      const matches = typeof test.expected === 'string' 
        ? result === test.expected
        : test.expected.test(result);
      
      if (matches) {
        console.log(`   ✅ PASS`);
        passed++;
      } else {
        console.log(`   ❌ FAIL - Expected: ${test.expected}`);
        failed++;
      }
    } catch (error) {
      console.log(`   ❌ ERROR: ${error.message}`);
      failed++;
    }
  }
  
  console.log('\n' + '='.repeat(70));
  console.log(`\n📊 Results: ${passed} passed, ${failed} failed`);
  
  if (failed === 0) {
    console.log('✅ All tests passed!\n');
  } else {
    console.log('⚠️  Some tests failed\n');
    process.exit(1);
  }
}

runTests().catch(error => {
  console.error('❌ Fatal error:', error);
  process.exit(1);
});
