import { useState, useEffect } from 'react'
import api from '../api/client'

const GENDER_OPTIONS = [
  { value: 'all', label: 'All' },
  { value: 'male', label: 'Male' },
  { value: 'female', label: 'Female' },
]

const SPEAKING_STYLES = [
  { value: 'professional', label: 'Professional' },
  { value: 'friendly', label: 'Friendly' },
  { value: 'calm', label: 'Calm' },
  { value: 'energetic', label: 'Energetic' },
  { value: 'conversational', label: 'Conversational' },
]

export function Settings() {
  const [settings, setSettings] = useState({
    voiceName: 'Kore',
    voiceGender: 'all',
    speakingStyle: 'professional',
    customSpeakingInstructions: '',
  })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState({ type: '', text: '' })
  const [voiceOptions, setVoiceOptions] = useState([])

  // Fetch settings on mount
  useEffect(() => {
    loadSettings()
    loadVoices()
  }, [])

  const loadSettings = async () => {
    try {
      const response = await api.get('/settings')
      if (response.data.success) {
        const { settings, availableVoices } = response.data
        setSettings({
          voiceName: settings.voiceName || 'Sadachbia',
          voiceGender: settings.voiceGender || 'all',
          speakingStyle: settings.speakingStyle || 'professional',
          customSpeakingInstructions: settings.customSpeakingInstructions || '',
        })
        if (Array.isArray(availableVoices)) {
          setVoiceOptions(availableVoices)
        }
      }
    } catch (error) {
      console.error('Failed to load settings:', error)
      setMessage({ type: 'error', text: 'Failed to load settings' })
    } finally {
      setLoading(false)
    }
  }

  const loadVoices = async () => {
    try {
      const response = await api.get('/settings/voices')
      if (response.data.success) {
        setVoiceOptions(Array.isArray(response.data.voices) ? response.data.voices : [])
      }
    } catch (error) {
      console.error('Failed to load voices:', error)
    }
  }

  const handleVoiceChange = (voiceName) => {
    setSettings(prev => ({ ...prev, voiceName }))
  }

  const handleStyleChange = (style) => {
    setSettings(prev => ({ ...prev, speakingStyle: style }))
  }

  const handleInstructionsChange = (e) => {
    setSettings(prev => ({ ...prev, customSpeakingInstructions: e.target.value }))
  }

  const handleGenderChange = (gender) => {
    setSettings(prev => ({ ...prev, voiceGender: gender }))
  }

  const handleSave = async () => {
    setSaving(true)
    setMessage({ type: '', text: '' })
    try {
      const response = await api.put('/settings', {
        voiceName: settings.voiceName,
        voiceGender: settings.voiceGender,
        speakingStyle: settings.speakingStyle,
        customSpeakingInstructions: settings.customSpeakingInstructions,
      })
      if (response.data.success) {
        setMessage({ type: 'success', text: 'Settings saved successfully!' })
      } else {
        setMessage({ type: 'error', text: response.data.message || 'Failed to save settings' })
      }
    } catch (error) {
      setMessage({ type: 'error', text: error.response?.data?.message || 'Failed to save settings' })
    } finally {
      setSaving(false)
    }
  }

  const filteredVoices = voiceOptions.filter(v => {
    if (settings.voiceGender === 'all') return true
    return v.gender === settings.voiceGender
  })

  if (loading) {
    return (
      <div className="max-w-3xl mx-auto py-12 px-4">
        <div className="flex items-center justify-center h-64">
          <div className="animate-spin rounded-full h-12 w-12 border-4 border-brand-600 border-t-transparent"></div>
        </div>
      </div>
    )
  }

  return (
    <div className="max-w-3xl mx-auto py-8 px-4 space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-primary-900">AI Voice Configuration</h1>
        <p className="text-primary-600 mt-2">Configure the AI voice agent's voice and speaking style</p>
      </div>

      {message.text && (
        <div className={`mb-6 p-4 rounded-lg ${message.type === 'success' ? 'bg-green-50 text-green-800 border border-green-200' :
          'bg-red-50 text-red-800 border border-red-200'
          }`}>
          {message.text}
        </div>
      )}

      <div className="bg-white rounded-xl border border-primary-200 p-6 space-y-6">
        {/* Voice Selection */}
        <div>
          <h3 className="text-lg font-semibold text-primary-900 mb-4">Voice Selection</h3>

          <div className="space-y-4">
            {/* Gender Filter */}
            <div>
              <label className="block text-sm font-medium text-primary-700 mb-2">Voice Gender</label>
              <div className="flex gap-2">
                {GENDER_OPTIONS.map(option => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => handleGenderChange(option.value)}
                    className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${settings.voiceGender === option.value
                      ? 'bg-brand-600 text-white'
                      : 'text-primary-700 hover:bg-primary-50'
                      }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Voice Dropdown */}
            <div>
              <label className="block text-sm font-medium text-primary-700 mb-2">AI Voice</label>
              <select
                value={settings.voiceName}
                onChange={e => handleVoiceChange(e.target.value)}
                className="w-full px-4 py-3 border border-primary-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-brand-500 bg-white"
              >
                {filteredVoices.map(voice => (
                  <option key={voice.name} value={voice.name}>
                    {voice.name} — {voice.gender} — {voice.description}
                  </option>
                ))}
              </select>
              {filteredVoices.length === 0 && (
                <p className="text-sm text-red-600 mt-1">No voices available for selected gender</p>
              )}
            </div>
          </div>
        </div>

        {/* Speaking Style */}
        <div className="border-t border-primary-200 pt-6">
          <h3 className="text-lg font-semibold text-primary-900 mb-4">Speaking Style</h3>

          <div className="space-y-4">
            {/* Style Selection */}
            <div>
              <label className="block text-sm font-medium text-primary-700 mb-2">Speaking Style</label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {SPEAKING_STYLES.map(style => (
                  <button
                    key={style.value}
                    type="button"
                    onClick={() => handleStyleChange(style.value)}
                    className={`p-4 rounded-xl border-2 text-sm font-medium transition-all ${settings.speakingStyle === style.value
                      ? 'border-brand-600 bg-brand-50 text-brand-700'
                      : 'border-primary-200 text-primary-700 hover:border-brand-300'
                      }`}
                  >
                    <span className="font-medium capitalize">{style.label}</span>
                    <p className="text-xs text-primary-500 mt-1 truncate">{style.value}</p>
                  </button>
                ))}
              </div>
            </div>

            {/* Custom Instructions */}
            <div>
              <label className="block text-sm font-medium text-primary-700 mb-2">Custom Speaking Instructions (Optional)</label>
              <textarea
                value={settings.customSpeakingInstructions}
                onChange={handleInstructionsChange}
                rows={3}
                maxLength={2000}
                className="w-full px-4 py-3 border border-primary-300 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-brand-500 resize-none"
                placeholder="Describe specific speaking instructions for the AI (e.g., 'Speak more slowly for elderly customers', 'Use more formal language', 'Be more enthusiastic')"
              />
              <p className="text-xs text-primary-500 mt-1 text-right">
                {settings.customSpeakingInstructions.length}/2000 characters
              </p>
            </div>
          </div>
        </div>

        {/* Current Configuration Preview */}
        <div className="bg-primary-50 border border-brand-200 rounded-xl p-4">
          <h4 className="font-medium text-primary-900 mb-2">Current Configuration Preview</h4>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <span className="text-primary-500">Voice:</span>
              <span className="font-medium text-primary-900 ml-2">{settings.voiceName}</span>
            </div>
            <div>
              <span className="text-primary-500">Gender:</span>
              <span className="font-medium text-primary-900 ml-2 capitalize">{settings.voiceGender}</span>
            </div>
            <div>
              <span className="text-primary-500">Style:</span>
              <span className="font-medium text-primary-900 ml-2 capitalize">{settings.speakingStyle}</span>
            </div>
            <div>
              <span className="text-primary-500">Custom Instructions:</span>
              <span className="font-medium text-primary-900 ml-2">
                {settings.customSpeakingInstructions || 'None'}
              </span>
            </div>
          </div>
        </div>

        {/* Save Button */}
        <div className="flex justify-end pt-4 border-t border-primary-200">
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="px-6 py-3 bg-brand-600 text-white font-medium rounded-lg hover:bg-brand-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {saving ? (
              <span className="flex items-center gap-2">
                <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
                Saving...
              </span>
            ) : (
              'Save Settings'
            )}
          </button>
        </div>
      </div>
    </div>
  )
}
