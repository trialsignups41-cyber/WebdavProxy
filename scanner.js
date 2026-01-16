require('dotenv').config();
const fs = require('fs');
const path = require('path');

// ==================== Configuration ====================
const CONFIG = {
  torbox: {
    url: process.env.TORBOX_URL || 'https://webdav.torbox.app',
    user: process.env.TORBOX_USER,
    pass: process.env.TORBOX_PASS
  },
  api: {
    tmdbKey: process.env.TMDB_API_KEY
  },
  rateLimit: {
    anilist: 1000, // 1 second
    tmdb: 250 // 250ms
  },
  files: {
    scanState: './scan-state.json',
    needsReview: './needs-review.json'
  }
};

// ==================== API Client ====================
class APIClient {
  constructor(baseURL, rateLimit) {
    this.baseURL = baseURL;
    this.rateLimit = rateLimit;
    this.lastRequest = 0;
  }
  
  async request(url, options = {}) {
    // Rate limiting
    const now = Date.now();
    const wait = Math.max(0, this.lastRequest + this.rateLimit - now);
    if (wait > 0) await sleep(wait);
    
    // Retry logic
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        this.lastRequest = Date.now();
        const response = await fetch(url, options);
        
        if (response.status === 429) {
          console.log(`  ⏳ Rate limited, waiting ${attempt * 2}s...`);
          await sleep(attempt * 2000);
          continue;
        }
        
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        
        return await response.json();
      } catch (error) {
        if (attempt === 3) throw error;
        await sleep(attempt * 1000);
      }
    }
  }
}

const aniListClient = new APIClient('https://graphql.anilist.co', CONFIG.rateLimit.anilist);
const tmdbClient = new APIClient('https://api.themoviedb.org/3', CONFIG.rateLimit.tmdb);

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

// ==================== AniList API ====================
async function searchAniList(title, retryShortTitle = true) {
  const query = `
    query ($search: String) {
      Media(search: $search, type: ANIME) {
        id
        title {
          romaji
          english
        }
        episodes
        format
        seasonYear
      }
    }
  `;

  try {
    const data = await aniListClient.request('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables: { search: title } })
    });

    const result = data.data?.Media;
    
    // If no result and retry enabled, try shorter title (first 3-4 words)
    if (!result && retryShortTitle && title.split(' ').length > 4) {
      const shortTitle = title.split(' ').slice(0, 4).join(' ');
      console.log(`    🔄 Retrying with shorter title: "${shortTitle}"`);
      return await searchAniList(shortTitle, false); // Don't retry again
    }
    
    return result;
  } catch (error) {
    console.error(`    AniList error: ${error.message}`);
    return null;
  }
}

// ==================== TMDB API ====================
async function searchTMDB(title, year, type = 'multi') {
  if (!CONFIG.api.tmdbKey) {
    console.error('    TMDB_API_KEY not set');
    return null;
  }

  try {
    const params = new URLSearchParams({
      api_key: CONFIG.api.tmdbKey,
      query: title
    });
    
    if (year) params.append('year', year);
    
    const url = `https://api.themoviedb.org/3/search/${type}?${params}`;
    const data = await tmdbClient.request(url);
    
    if (data.results && data.results.length > 0) {
      const result = data.results[0];
      return {
        id: result.id,
        title: result.title || result.name,
        year: result.release_date?.substring(0, 4) || result.first_air_date?.substring(0, 4),
        type: result.media_type || type,
        isTV: result.media_type === 'tv' || type === 'tv'
      };
    }
    return null;
  } catch (error) {
    console.error(`    TMDB error: ${error.message}`);
    return null;
  }
}

async function getTVShowDetails(tvId) {
  if (!CONFIG.api.tmdbKey) return null;

  try {
    const url = `https://api.themoviedb.org/3/tv/${tvId}?api_key=${CONFIG.api.tmdbKey}`;
    const data = await tmdbClient.request(url);
    
    return {
      title: data.name,
      year: data.first_air_date?.substring(0, 4),
      seasons: data.number_of_seasons
    };
  } catch (error) {
    console.error(`    TMDB TV details error: ${error.message}`);
    return null;
  }
}

// ==================== Filename Parsing ====================

// Pure JavaScript anime filename parser (no native dependencies)
function parseAnimeFilename(filename) {
  try {
    const nameWithoutExt = filename.replace(/\.(mkv|mp4|avi|m4v)$/i, '');
    
    // Remove common quality/format tags
    const cleaned = nameWithoutExt
      .replace(/\[.*?\]/g, ' ')  // Remove [tags]
      .replace(/\(.*?\)/g, ' ')  // Remove (tags)
      .replace(/\b(1080p|720p|480p|2160p|4K|UHD|HD|HEVC|AVC|x264|x265|AAC|FLAC|BD|BluRay|WEB-DL|WEBRip|Remux|DTS|TrueHD|Atmos|HDR|SDR|DoVi|DV)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    
    // Pattern 1: Show Name - 01 or Show Name - EP01
    let match = cleaned.match(/^(.+?)\s*-\s*(?:ep?\.?\s*)?(\d{1,3})(?:\s|$)/i);
    if (match) {
      return {
        type: 'anime',
        title: match[1].trim(),
        episode: match[2],
        season: 1
      };
    }
    
    // Pattern 2: Show Name 01 or Show Name EP01
    match = cleaned.match(/^(.+?)\s+(?:ep?\.?\s*)?(\d{1,3})(?:\s|$)/i);
    if (match && match[1].length > 3) { // Ensure title is substantial
      return {
        type: 'anime',
        title: match[1].trim(),
        episode: match[2],
        season: 1
      };
    }
    
    // Pattern 3: Show Name S01E01 format (could be anime)
    match = cleaned.match(/^(.+?)\s+S(\d+)E(\d+)/i);
    if (match) {
      return {
        type: 'anime',
        title: match[1].trim(),
        episode: match[3],
        season: match[2]
      };
    }
  } catch (error) {
    // Not anime format
  }
  return null;
}

function parseStandardFilename(filename) {
  let nameWithoutExt = filename.replace(/\.(mkv|mp4|avi|m4v)$/i, '');
  
  // Strip website prefix (e.g., "www.UIndex.org - Wednesday S02E02")
  nameWithoutExt = nameWithoutExt.replace(/^www\.\w+\.\w+\s+-\s+/, '');
  
  // Strip filename suffixes like _rmx, _remaster, etc.
  nameWithoutExt = nameWithoutExt.replace(/[_-](rmx|remaster|extended|dc|unrated|directors?[_-]?cut)$/i, '');
  
  // Check for movie sequels (e.g., "The Lego Movie 2 (2019)")
  // Pattern: Movie Name [number] (year) - should be treated as movie, not episode
  const movieSequelPattern = /^(.+?)\s+(\d)\s+.*?[\(\[]?(\d{4})[\)\]]?/i;
  const movieSequelMatch = nameWithoutExt.match(movieSequelPattern);
  if (movieSequelMatch) {
    return {
      type: 'movie',
      title: `${movieSequelMatch[1]} ${movieSequelMatch[2]}`.replace(/\./g, ' ').trim(),
      year: movieSequelMatch[3]
    };
  }
  
  // Clean quality tags first
  const cleanName = nameWithoutExt
    .replace(/\b(1080p|720p|480p|2160p|4K|UHD|HD|WEBRip|Remux|BDRip|BluRay|WEB-DL|HEVC|AVC|x264|x265|AAC|FLAC|DTS|TrueHD|Atmos|HDR|SDR|DoVi|DV|BD)\b/gi, ' ')
    .replace(/\s+/g, ' ');
  
  // TV: Show.Name.S01E01 or Show.Name.1x01 or S01E01-Title
  const tvPattern = /^(.+?)[.\s]*(?:S(\d+)E(\d+)|(\d+)x(\d+))/i;
  const tvMatch = cleanName.match(tvPattern);
  
  if (tvMatch) {
    const title = tvMatch[1].replace(/\./g, ' ').trim();
    const season = tvMatch[2] || tvMatch[4];
    const episode = tvMatch[3] || tvMatch[5];
    
    return {
      type: 'tv',
      title: title,
      season: parseInt(season),
      episode: parseInt(episode)
    };
  }
  
  // Movie: Movie.Name.2024 or Movie.Name.(2024)
  const moviePattern = /^(.+?)[.\s]+[\(\[]?(\d{4})[\)\]]?/i;
  const movieMatch = cleanName.match(moviePattern);
  
  if (movieMatch) {
    return {
      type: 'movie',
      title: movieMatch[1].replace(/\./g, ' ').trim(),
      year: movieMatch[2]
    };
  }
  
  // Fallback: treat as movie without year
  return {
    type: 'movie',
    title: cleanName.replace(/\./g, ' ').replace(/[\[\(].*?[\]\)]/g, '').trim()
  };
}

// ==================== Path Generation ====================
function generateAnimeFilename(metadata, animeInfo) {
  const title = animeInfo.title.english || animeInfo.title.romaji;
  const season = String(metadata.season).padStart(2, '0');
  const episode = String(metadata.episode).padStart(2, '0');
  const year = animeInfo.seasonYear ? ` (${animeInfo.seasonYear})` : '';
  
  return `${title}${year}/Season ${season}/${title} - S${season}E${episode}.mkv`;
}

function generateTVFilename(metadata, tvInfo) {
  const season = String(metadata.season).padStart(2, '0');
  const episode = String(metadata.episode).padStart(2, '0');
  const year = tvInfo.year ? ` (${tvInfo.year})` : '';
  
  return `${tvInfo.title}${year}/Season ${season}/${tvInfo.title} - S${season}E${episode}.mkv`;
}

function generateMovieFilename(metadata, movieInfo) {
  const year = movieInfo.year ? ` (${movieInfo.year})` : '';
  return `${movieInfo.title}${year}/${movieInfo.title}${year}.mkv`;
}

// ==================== File Processing ====================
async function processFile(filePath, cache, needsReview = {}) {
  const filename = path.basename(filePath);
  const dirName = path.basename(path.dirname(filePath));
  
  // Only process video files
  if (!filename.match(/\.(mkv|mp4|avi|m4v)$/i)) {
    return null;
  }

  console.log(`\n  📄 ${filename}`);
  console.log(`  📁 Folder: ${dirName}`);
  
  // Strip filename suffixes
  const cleanFilename = filename.replace(/[_-](rmx|remaster|extended|dc|unrated)\.(mkv|mp4|avi|m4v)$/i, '.$2');
  
  // Try anime parser first
  let metadata = parseAnimeFilename(cleanFilename);
  let isAnime = metadata !== null;
  
  // If filename doesn't have title, try folder name
  if (!metadata || !metadata.title) {
    // Clean folder name more aggressively
    const cleanedFolder = dirName
      .replace(/\bwww\.\w+\.\w+\b/gi, ' ')  // Remove website domains
      .replace(/\b(S\d+|1080p|720p|2160p|480p|4K|UHD|HD|Dual Audio|BDRip|WEB-DL|WEBRip|BluRay|Remux|x265|x264|HEVC|AVC|10 bits?|8 bits?|DD[+]?|DDP|EMBER|AMZN|WEB|EAC3|AAC|FLAC|DTS|TrueHD|Atmos|HDR|SDR|DoVi|DV|BD)\b/gi, ' ')
      .replace(/-[A-Z0-9]+$/i, '')  // Remove release group suffix like -TTGA, -EMBER
      .replace(/[+\-]+/g, ' ')  // Remove leftover + and - characters
      .replace(/\s+/g, ' ')
      .trim();
    
    const folderMetadata = parseAnimeFilename(cleanedFolder);
    
    if (folderMetadata && folderMetadata.title) {
      // Extract episode number from filename - prioritize S01E01 format
      let episodeMatch = filename.match(/S\d+E(\d+)/i);
      if (!episodeMatch) {
        episodeMatch = filename.match(/(?:ep?\.?\s*)?(\d+)/i);
      }
      
      if (episodeMatch) {
        console.log(`    🔍 Using folder name: ${cleanedFolder}`);
        metadata = {
          type: 'anime',
          title: folderMetadata.title,
          episode: episodeMatch[1],
          season: folderMetadata.season || 1,
          year: folderMetadata.year
        };
        isAnime = true;
      }
    }
  }
  
  // Special case: filename starts with S##E## pattern but no title extracted
  // Use folder name as title (common for anime releases)
  if (!isAnime && !metadata?.title && /^S\d+E\d+/i.test(cleanFilename)) {
    console.log(`    🔍 Filename starts with S##E##, using folder as title`);
    const cleanedFolder = dirName
      .replace(/\bwww\.\w+\.\w+\b/gi, ' ')
      .replace(/\b(1080p|720p|2160p|480p|4K|UHD|HD|Dual Audio|BDRip|WEB-DL|WEBRip|BluRay|Remux|x265|x264|HEVC|AVC|10 bits?|8 bits?|DD[+]?|DDP|EMBER|AMZN|WEB|EAC3|AAC|FLAC|DTS|TrueHD|Atmos|HDR|SDR|DoVi|DV|BD)\b/gi, ' ')
      .replace(/\bS\d+\b/gi, ' ')  // Remove S01 from folder name
      .replace(/-[A-Z0-9]+$/i, '')  // Remove release group suffix like -TTGA, -EMBER
      .replace(/[+\-]+/g, ' ')  // Remove leftover + and - characters
      .replace(/\s+/g, ' ')
      .trim();
    
    const episodeMatch = cleanFilename.match(/S(\d+)E(\d+)/i);
    if (episodeMatch && cleanedFolder) {
      metadata = {
        type: 'anime',
        title: cleanedFolder,
        season: parseInt(episodeMatch[1]),
        episode: parseInt(episodeMatch[2])
      };
      isAnime = true;
    }
  }
  
  // Detect if this looks like anime based on folder/filename patterns
  if (!isAnime) {
    // Check for anime release groups
    const hasAnimeIndicators = 
      /\[(SubsPlease|Erai-raws|HorribleSubs|Commie|MTBB|One Pace|tracen|Judas|Yameii|Trix|Isekai|sam)\]/i.test(dirName) ||
      /\[(SubsPlease|Erai-raws|HorribleSubs|Commie|MTBB|One Pace|tracen|Judas|Yameii|Trix|Isekai|sam)\]/i.test(filename);
    
    if (hasAnimeIndicators) {
      console.log(`    🎌 Detected anime release group, forcing anime parsing`);
      
      // Clean folder name before using as title
      let title = dirName
        .replace(/\[.*?\]/g, ' ')  // Remove all [tags] including release groups
        .replace(/\(.*?\)/g, ' ')  // Remove all (tags)
        .replace(/\b(1080p|720p|2160p|480p|4K|UHD|HD|Dual Audio|BDRip|WEB-DL|WEBRip|BluRay|Remux|x265|x264|HEVC|AVC|10 bits?|8 bits?|DD[+]?|DDP|EMBER|AMZN|WEB|EAC3|AAC|FLAC|DTS|TrueHD|Atmos|HDR|SDR|DoVi|DV|BD)\b/gi, ' ')
        .replace(/-[A-Z0-9]+$/i, '')  // Remove release group suffix like -TTGA, -EMBER
        .replace(/[+\-]+/g, ' ')  // Remove leftover + and - characters
        .replace(/\s+/g, ' ')
        .trim();
      
      // One Pace arc mapping (skip for now per user request)
      const onePaceArcs = {
        'Drum Island': 'One Piece',
        'Jaya': 'One Piece',
        'Romance Dawn': 'One Piece',
        'Arabasta': 'One Piece',
        'Skypiea': 'One Piece'
      };
      
      // Check if folder name contains One Pace arc
      for (const [arc, series] of Object.entries(onePaceArcs)) {
        if (new RegExp(arc, 'i').test(dirName)) {
          title = series;
          console.log(`    🏴‍☠️ One Pace arc detected: ${arc} → ${series}`);
          break;
        }
      }
      
      // Extract episode number from filename
      const episodeMatch = filename.match(/(?:ep?\.?\s*)?(\d{1,3})/);
      if (episodeMatch && title) {
        metadata = {
          type: 'anime',
          title: title,
          episode: episodeMatch[1],
          season: 1
        };
        isAnime = true;
      }
    }
  }
  
  // Fall back to standard parser
  if (!isAnime) {
    metadata = parseStandardFilename(filename);
  }
  
  if (!metadata || !metadata.title) {
    console.log(`    ⚠️  Could not parse filename`);
    return null;
  }
  
  console.log(`    📋 Type: ${isAnime ? 'Anime' : metadata.type}`);
  console.log(`    📝 Title: ${metadata.title}`);
  if (metadata.episode) console.log(`    🔢 Episode: ${metadata.episode}`);
  
  let properPath = null;
  
  try {
    if (isAnime) {
      // Anime processing
      const cacheKey = `anime:${metadata.title}`;
      let animeInfo = cache[cacheKey];
      
      if (!animeInfo) {
        console.log(`    🔎 Searching AniList for: "${metadata.title}"`);
        animeInfo = await searchAniList(metadata.title);
        if (animeInfo) {
          cache[cacheKey] = animeInfo;
        }
      }
      
      if (!animeInfo) {
        console.log(`    ⚠️  No AniList match`);
        
        // Fallback: Try TMDB movie (for anime movies)
        console.log(`    🔄 Trying TMDB movie fallback...`);
        const movieInfo = await searchTMDB(metadata.title, metadata.year, 'movie');
        if (movieInfo) {
          cache[`fallback-movie:${metadata.title}`] = movieInfo;
          properPath = generateMovieFilename(metadata, movieInfo);
          console.log(`    ✓ ${movieInfo.title} (${movieInfo.year}) [TMDB movie]`);
        } else {
          // Log to needs-review
          needsReview[filePath] = {
            filename,
            folder: dirName,
            detectedType: 'anime',
            detectedTitle: metadata.title,
            attempts: [
              { api: 'anilist', query: metadata.title, result: 'no-match' },
              { api: 'tmdb-movie', query: metadata.title, result: 'no-match' }
            ],
            timestamp: new Date().toISOString()
          };
          return null;
        }
      } else {
        properPath = generateAnimeFilename(metadata, animeInfo);
        console.log(`    ✓ ${animeInfo.title.english || animeInfo.title.romaji}`);
      }
      
    } else if (metadata.type === 'tv') {
      // TV show processing
      const cacheKey = `tv:${metadata.title}`;
      let tvInfo = cache[cacheKey];
      
      if (!tvInfo) {
        const searchResult = await searchTMDB(metadata.title, null, 'tv');
        if (searchResult?.id) {
          tvInfo = await getTVShowDetails(searchResult.id);
          if (tvInfo) cache[cacheKey] = tvInfo;
        }
      }
      
      if (!tvInfo) {
        console.log(`    ⚠️  No TMDB match`);
        
        // Fallback: Try AniList (might be anime misclassified as TV)
        console.log(`    🔄 Trying AniList fallback...`);
        const animeInfo = await searchAniList(metadata.title);
        if (animeInfo) {
          cache[`fallback-anime:${metadata.title}`] = animeInfo;
          properPath = generateAnimeFilename(metadata, animeInfo);
          console.log(`    ✓ ${animeInfo.title.english || animeInfo.title.romaji} [AniList]`);
        } else {
          // Log to needs-review
          needsReview[filePath] = {
            filename,
            folder: dirName,
            detectedType: 'tv',
            detectedTitle: metadata.title,
            attempts: [
              { api: 'tmdb-tv', query: metadata.title, result: 'no-match' },
              { api: 'anilist', query: metadata.title, result: 'no-match' }
            ],
            timestamp: new Date().toISOString()
          };
          return null;
        }
      } else {
        properPath = generateTVFilename(metadata, tvInfo);
        console.log(`    ✓ ${tvInfo.title} (${tvInfo.year})`);
      }
      
    } else if (metadata.type === 'movie') {
      // Movie processing
      const cacheKey = `movie:${metadata.title}:${metadata.year || 'unknown'}`;
      let movieInfo = cache[cacheKey];
      
      if (!movieInfo) {
        movieInfo = await searchTMDB(metadata.title, metadata.year, 'movie');
        if (movieInfo) cache[cacheKey] = movieInfo;
      }
      
      if (!movieInfo) {
        console.log(`    ⚠️  No TMDB match`);
        
        // Fallback: Try AniList (might be anime movie)
        console.log(`    🔄 Trying AniList fallback...`);
        const animeInfo = await searchAniList(metadata.title);
        if (animeInfo && animeInfo.format && /movie/i.test(animeInfo.format)) {
          cache[`fallback-anime:${metadata.title}`] = animeInfo;
          // Generate as anime movie (single episode)
          const movieMetadata = { ...metadata, episode: '01', season: 1 };
          properPath = generateAnimeFilename(movieMetadata, animeInfo);
          console.log(`    ✓ ${animeInfo.title.english || animeInfo.title.romaji} [AniList movie]`);
        } else {
          // Log to needs-review
          needsReview[filePath] = {
            filename,
            folder: dirName,
            detectedType: 'movie',
            detectedTitle: metadata.title,
            year: metadata.year,
            attempts: [
              { api: 'tmdb-movie', query: metadata.title, year: metadata.year, result: 'no-match' },
              { api: 'anilist', query: metadata.title, result: animeInfo ? 'wrong-format' : 'no-match' }
            ],
            timestamp: new Date().toISOString()
          };
          return null;
        }
      } else {
        properPath = generateMovieFilename(metadata, movieInfo);
        console.log(`    ✓ ${movieInfo.title} (${movieInfo.year})`);
      }
    }
  } catch (error) {
    console.log(`    ❌ ${error.message}`);
    return null;
  }
  
  if (!properPath) return null;
  
  // Generate full virtual path
  const dirPath = path.dirname(filePath);
  const virtualPath = `${dirPath}/${properPath}`;
  
  console.log(`    → ${properPath}`);
  
  return { realPath: filePath, virtualPath };
}

// ==================== Main Mapping Generator ====================
async function autoGenerateRenameMappings(torboxFiles, existingMappings = {}) {
  const renameMap = { ...existingMappings };  // Start with existing mappings
  const cache = {};
  const needsReview = loadNeedsReview();
  
  console.log(`\n🎬 Processing ${torboxFiles.length} files...`);
  
  let processed = 0;
  let matched = 0;
  
  for (const filePath of torboxFiles) {
    try {
      const result = await processFile(filePath, cache, needsReview);
      if (result) {
        renameMap[result.realPath] = result.virtualPath;
        matched++;
        
        // Remove from needs-review if it was there
        if (needsReview[filePath]) {
          delete needsReview[filePath];
        }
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
      'Depth': '1'  // Only root level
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
        if (response.includes('<D:collection>')) continue; // Skip folders
        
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

// ==================== Utility ====================
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ==================== Main Execution ====================
async function main() {
  // Setup logging
  const logFile = './scanner.log';
  const originalLog = console.log;
  const logStream = fs.createWriteStream(logFile, { flags: 'w' });
  
  console.log = function(...args) {
    const message = args.join(' ');
    originalLog.apply(console, args);
    logStream.write(message + '\n');
  };
  
  console.log('🔍 Scanning TorBox WebDAV...');
  console.log(`📝 Logging to ${logFile}`);
  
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
    
    console.log(`📁 Total: ${newFiles.length + unchangedFiles.length} files (${newFiles.length} new/modified, ${unchangedFiles.length} unchanged)`);

    console.log('\n🤖 Generating rename mappings...');
    console.log('   • Anime → AniList (with TMDB movie fallback)');
    console.log('   • TV Shows → TMDB (with AniList fallback)');
    console.log('   • Movies → TMDB (with AniList fallback)');
    
    // Load existing mappings for unchanged files
    let existingMap = {};
    try {
      if (fs.existsSync('./rename-map.json')) {
        const fullMap = JSON.parse(fs.readFileSync('./rename-map.json', 'utf8'));
        // Extract mappings for unchanged files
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
    
    // Process only new/modified files
    const renameMap = await autoGenerateRenameMappings(newFiles, existingMap);

    // Load manual overrides
    let manualMap = {};
    try {
      if (fs.existsSync('./manual-overrides.json')) {
        manualMap = JSON.parse(fs.readFileSync('./manual-overrides.json', 'utf8'));
        console.log(`\n📝 Loaded ${Object.keys(manualMap).length} manual overrides`);
      }
    } catch (error) {
      console.log('\n📝 No manual overrides found');
    }

    // Merge (manual overrides take precedence)
    const finalMap = { ...renameMap, ...manualMap };

    // Save to file
    fs.writeFileSync('./rename-map.json', JSON.stringify(finalMap, null, 2));
    
    // Update scan state
    state.lastScan = new Date().toISOString();
    saveScanState(state);
    
    console.log(`\n✅ Generated ${Object.keys(renameMap).length} total mappings`);
    console.log(`✅ Final count: ${Object.keys(finalMap).length} (including manual overrides)`);
    console.log(`💾 Saved state for next incremental scan`);
    console.log(`📝 Saved to rename-map.json\n`);
    
    logStream.end();
  } catch (error) {
    console.error('❌ Fatal error:', error.message);
    logStream.end();
    process.exit(1);
  }
}

// Run if called directly
if (require.main === module) {
  main();
}

module.exports = { autoGenerateRenameMappings, scanTorBoxFiles };
