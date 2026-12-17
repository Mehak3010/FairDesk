import { useEffect, useState } from 'react';
import { getApiKey, getApiUrl, setApiConfig } from '../api';

/** Lets a reviewer point the build at their own deployment without a rebuild. */
export default function SettingsPanel() {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setUrl(getApiUrl());
    setKey(getApiKey());
  }, []);

  if (!open) {
    return (
      <button className="settings-toggle" onClick={() => setOpen(true)}>
        API settings
      </button>
    );
  }

  return (
    <div className="settings">
      <h3>API settings</h3>
      <label>
        API URL
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://xxxx.execute-api.us-east-1.amazonaws.com/prod" />
      </label>
      <label>
        API key
        <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="from sam output ApiKeyId" />
      </label>
      <div className="settings-actions">
        <button
          onClick={() => {
            setApiConfig(url, key);
            setSaved(true);
            setTimeout(() => setSaved(false), 1500);
          }}
        >
          Save
        </button>
        <button className="ghost" onClick={() => setOpen(false)}>
          Close
        </button>
        {saved && <span className="saved">Saved</span>}
      </div>
      <p className="hint">Stored in your browser only. Nothing is sent anywhere except the API URL above.</p>
    </div>
  );
}
