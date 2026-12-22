// Text-to-Speech Service
// Handles TTS functionality for presentation mode

class TTSService {
  constructor() {
    this.isSpeaking = false;
    this.isLoading = false; // True when TTS is loading/preparing but not yet playing
    this.currentUtterance = null;
    this.voice = null;
    this.rate = 1.0;
    this.pitch = 1.0;
    this.volume = 1.0;
    this.settings = null; // Will be loaded from settings

    // Synchronous queue system - only allow one speech operation at a time
    this.speechQueue = [];
    this.isProcessingQueue = false;
    this.currentSpeechController = null; // AbortController for current speech

    // Mutex lock to prevent concurrent audio operations
    this.audioMutex = {
      locked: false,
      queue: []
    };

    // Initialize settings and voices when available
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      this.initializeVoices();
    }
    
    // Delay TTS settings loading to ensure Electron handlers are ready.
    // CommonJS tests can require this module without a browser window.
    if (typeof window !== 'undefined') {
      setTimeout(() => {
        this.loadSettings();
      }, 1000);
    } else {
      this.setDefaults();
    }
  }

  async loadSettings(retryCount = 0) {
    if (typeof window !== 'undefined' && window.electronAPI?.speech?.test) {
      try {
        // First check if the handler is available by testing a simple TTS handler
        await window.electronAPI.speech.test();
        
        const result = await window.electronAPI.speech.getSettings();
        if (result.success) {
          this.settings = result.settings;
          this.applySettings();
          console.log('[TTS] Settings loaded:', this.settings);
          return;
        }
      } catch (error) {
        // If it's a "no handler registered" error and we haven't retried too many times, wait and retry
        if (error.message.includes('No handler registered') && retryCount < 3) {
          console.log(`[TTS] Handlers not ready yet, retrying in ${(retryCount + 1) * 500}ms... (attempt ${retryCount + 1}/3)`);
          setTimeout(() => {
            this.loadSettings(retryCount + 1);
          }, (retryCount + 1) * 500);
          
          // Use defaults temporarily
          this.setDefaults();
          return;
        }
        
        console.warn('[TTS] Could not load TTS settings, using defaults:', error.message);
      }
    }
    
    // Use defaults if settings can't be loaded
    this.setDefaults();
  }
  
  setDefaults() {
    this.settings = {
      enabled: false,
      webSpeech: {
        rate: 1.0,
        pitch: 1.0,
        volume: 1.0,
        voice: null
      },
      autoSpeak: true,
      stopOnSlideChange: true,
      cleanMarkdown: true,
      speakSpeakerNotes: true
    };
    
    this.applySettings();
  }

  applySettings() {
    if (!this.settings) return;
    
    // Apply Web Speech settings
    this.rate = this.settings.webSpeech.rate;
    this.pitch = this.settings.webSpeech.pitch;
    this.volume = this.settings.webSpeech.volume;
  }

  initializeVoices() {
    const loadVoices = () => {
      const voices = window.speechSynthesis.getVoices();
      // Prefer English voices
      this.voice = voices.find(voice => voice.lang.startsWith('en-')) || voices[0];
      console.log('[TTS] Available voices:', voices.length);
      console.log('[TTS] Selected voice:', this.voice?.name);
    };

    // Load voices immediately if available
    loadVoices();
    
    // Also listen for voices changed event (needed for some browsers)
    if (window.speechSynthesis.onvoiceschanged !== undefined) {
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }
  }

  async speak(text, options = {}) {
    console.log('[TTS] === SPEAK CALLED ===');
    console.log('[TTS] Text length:', text?.length || 0);
    console.log('[TTS] Mutex locked:', this.audioMutex.locked);

    if (!text) {
      console.warn('[TTS] Cannot speak - no text provided');
      return Promise.resolve();
    }

    // Set loading state immediately
    this.isLoading = true;
    console.log('[TTS] isLoading set to true');

    // Wait for mutex if locked
    if (this.audioMutex.locked) {
      console.log('[TTS] Mutex is locked, waiting...');
      await new Promise(resolve => {
        this.audioMutex.queue.push(resolve);
      });
    }

    // Lock the mutex
    this.audioMutex.locked = true;
    console.log('[TTS] Mutex acquired, stopping all existing audio');
    
    // IMMEDIATELY stop everything and clear the queue
    this.clearQueue();
    await this.forceStopImmediate();
    
    // Clean the text for better speech
    const cleanText = this.cleanTextForSpeech(text);
    console.log('[TTS] Cleaned text (first 100 chars):', cleanText.substring(0, 100));
    
    console.log('[TTS] Starting immediate speech');
    
    try {
      const result = await this.performImmediateSpeech(cleanText, options);
      return result;
    } finally {
      // Release mutex and process queue
      this.releaseMutex();
    }
  }
  
  releaseMutex() {
    console.log('[TTS] Releasing mutex');
    this.audioMutex.locked = false;
    
    // Process next in queue if any
    if (this.audioMutex.queue.length > 0) {
      const next = this.audioMutex.queue.shift();
      console.log('[TTS] Processing next in mutex queue');
      next();
    }
  }
  
  clearQueue() {
    console.log('[TTS] Clearing speech queue');
    this.speechQueue = [];
    this.isProcessingQueue = false;
    
    // Cancel current speech controller if exists
    if (this.currentSpeechController) {
      this.currentSpeechController.abort();
      this.currentSpeechController = null;
    }
  }
  
  async forceStopImmediate() {
    console.log('[TTS] Immediate force stop');
    this.isSpeaking = false;
    // DON'T clear isLoading here - it's managed by speak() and the audio callbacks
    // Clearing it here would cause race conditions when a new speak() call is waiting for mutex
    
    // Cancel Web Speech API
    if (window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch (e) {}
      this.currentUtterance = null;
    }
    
    // Cancel any pending AbortControllers
    if (this.currentSpeechController) {
      this.currentSpeechController.abort();
      this.currentSpeechController = null;
    }
    
    // Small delay to ensure cleanup
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  
  async performImmediateSpeech(text, options) {
    // Create abort controller for this speech operation
    this.currentSpeechController = new AbortController();
    const signal = this.currentSpeechController.signal;

    try {
      if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
        this.isLoading = false;
        console.warn('[TTS] speechSynthesis not available');
        return Promise.resolve();
      }

      console.log('[TTS] Using Web Speech API provider');
      return await this.speakWithWebSpeechImmediate(text, options, signal);

    } catch (error) {
      if (error.name === 'AbortError') {
        console.log('[TTS] Speech was aborted');
        return Promise.resolve();
      }
      throw error;
    } finally {
      this.currentSpeechController = null;
    }
  }

  async speakWithWebSpeechImmediate(text, options = {}, signal) {
    return new Promise((resolve, reject) => {
      // Set up abort listener
      const abortListener = () => {
        console.log('[TTS] Web Speech aborted');
        this.isSpeaking = false;
        this.isLoading = false;
        if (window.speechSynthesis) {
          window.speechSynthesis.cancel();
        }
        this.currentUtterance = null;
        resolve(); // Resolve, don't reject, for graceful cancellation
      };
      
      if (signal.aborted) {
        abortListener();
        return;
      }
      
      signal.addEventListener('abort', abortListener);
      
      try {
        // Create utterance
        this.currentUtterance = new SpeechSynthesisUtterance(text);
        
        // Set voice and parameters
        if (this.voice) {
          this.currentUtterance.voice = this.voice;
        }
        this.currentUtterance.rate = options.rate || this.rate;
        this.currentUtterance.pitch = options.pitch || this.pitch;
        this.currentUtterance.volume = options.volume || this.volume;
        
        // Set up event handlers
        this.currentUtterance.onstart = () => {
          this.isSpeaking = true;
          this.isLoading = false;
          console.log('[TTS] Started speaking with Web Speech API, isSpeaking=true, isLoading=false');
          if (options.onStart) options.onStart();
        };

        this.currentUtterance.onend = () => {
          this.isSpeaking = false;
          this.isLoading = false;
          this.currentUtterance = null;
          console.log('[TTS] Finished speaking with Web Speech API');
          if (options.onEnd) options.onEnd();
          signal.removeEventListener('abort', abortListener);
          resolve();
        };

        this.currentUtterance.onerror = (event) => {
          this.isSpeaking = false;
          this.isLoading = false;
          this.currentUtterance = null;
          console.error('[TTS] Web Speech API error:', event);
          if (options.onError) options.onError(event);
          signal.removeEventListener('abort', abortListener);

          // Only reject if it's not an interruption error
          if (event.error !== 'interrupted') {
            reject(event);
          } else {
            console.log('[TTS] Web Speech was interrupted, resolving normally');
            resolve();
          }
        };
        
        if (signal.aborted) {
          abortListener();
          return;
        }
        
        // Start speaking
        console.log('[TTS] Starting Web Speech synthesis');
        window.speechSynthesis.speak(this.currentUtterance);
        
      } catch (error) {
        this.isSpeaking = false;
        this.currentUtterance = null;
        console.error('[TTS] Error setting up Web Speech:', error);
        signal.removeEventListener('abort', abortListener);
        reject(error);
      }
    });
  }

  stop() {
    console.log('[TTS] Stop requested - clearing all operations');
    
    // Cancel mutex queue
    this.audioMutex.queue = [];
    
    this.clearQueue();
    this.forceStopImmediate();
    
    // Release mutex if locked
    if (this.audioMutex.locked) {
      this.releaseMutex();
    }
  }

  async forceStop() {
    console.log('[TTS] Legacy force stop - using immediate stop');
    this.clearQueue();
    await this.forceStopImmediate();
  }

  pause() {
    if (window.speechSynthesis && this.isSpeaking) {
      window.speechSynthesis.pause();
      console.log('[TTS] Paused speaking');
    }
  }

  resume() {
    if (window.speechSynthesis) {
      window.speechSynthesis.resume();
      console.log('[TTS] Resumed speaking');
    }
  }

  cleanTextForSpeech(text) {
    // Remove markdown formatting
    let clean = text
      // Remove code blocks
      .replace(/```[\s\S]*?```/g, '')
      // Remove inline code
      .replace(/`[^`]+`/g, (match) => match.slice(1, -1))
      // Remove bold/italic markers
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/_([^_]+)_/g, '$1')
      // Remove links but keep text
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      // Remove headers
      .replace(/^#+\s+/gm, '')
      // Remove bullet points
      .replace(/^[\s]*[-*+]\s+/gm, '')
      // Remove numbered lists
      .replace(/^[\s]*\d+\.\s+/gm, '')
      // Remove blockquotes
      .replace(/^>\s+/gm, '')
      // Remove horizontal rules
      .replace(/^---+$/gm, '')
      // Clean up extra whitespace
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    
    return clean;
  }

  setVoice(voiceName) {
    if (window.speechSynthesis) {
      const voices = window.speechSynthesis.getVoices();
      const voice = voices.find(v => v.name === voiceName);
      if (voice) {
        this.voice = voice;
        console.log('[TTS] Web Speech voice set to:', voice.name);
      }
    }
  }

  setRate(rate) {
    this.rate = Math.max(0.1, Math.min(10, rate));
  }

  setPitch(pitch) {
    this.pitch = Math.max(0, Math.min(2, pitch));
  }

  setVolume(volume) {
    this.volume = Math.max(0, Math.min(1, volume));
  }

  getVoices() {
    if (window.speechSynthesis) {
      return window.speechSynthesis.getVoices();
    }
    return [];
  }

  // Settings management
  getSettings() {
    return this.settings;
  }

  async updateSettings(newSettings) {
    if (this.settings) {
      this.settings = { ...this.settings, ...newSettings };
      this.applySettings();
      
      // Save to backend if available
      if (window.electronAPI?.settings?.updateSettingsCategory) {
        try {
          await window.electronAPI.settings.updateSettingsCategory('tts', newSettings);
          console.log('[TTS] Settings updated and saved');
        } catch (error) {
          console.warn('[TTS] Could not save TTS settings:', error);
        }
      }
    }
  }

  // Convenience methods for common settings
  async setWebSpeechRate(rate) {
    await this.updateSettings({
      webSpeech: { ...this.settings.webSpeech, rate }
    });
  }

  async setWebSpeechPitch(pitch) {
    await this.updateSettings({
      webSpeech: { ...this.settings.webSpeech, pitch }
    });
  }

  async setWebSpeechVolume(volume) {
    await this.updateSettings({
      webSpeech: { ...this.settings.webSpeech, volume }
    });
  }

  async setAutoSpeak(enabled) {
    await this.updateSettings({ autoSpeak: enabled });
  }

}

// Create singleton instance
const ttsService = new TTSService();

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
  module.exports = ttsService;
} else if (typeof window !== 'undefined') {
  window.ttsService = ttsService;
}
