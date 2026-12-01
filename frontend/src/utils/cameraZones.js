// Shared by CameraLayer (pins) and CameraModal (viewer): one place for the
// region names and colours, and for what each kind of stream is.

export const CAMERA_ZONES = {
  ukraine:       { label: 'Ukraine',                    color: '#ff8a3d' },
  lebanon:       { label: 'Israel & Lebanon',           color: '#ff5a5a' },
  persiangulf:   { label: 'Middle East & Gulf',         color: '#ff5a5a' },
  med:           { label: 'Mediterranean & Gibraltar',  color: '#4cc3ff' },
  atlantic:      { label: 'North Atlantic',             color: '#4cc3ff' },
  baltic:        { label: 'Baltic – NATO eastern flank', color: '#6aa8ff' },
  black_sea:     { label: 'Black Sea',                  color: '#3dd6e0' },
  taiwan_strait: { label: 'Taiwan Strait',              color: '#ffc24d' },
  south_cs:      { label: 'South China Sea',            color: '#ffc24d' },
  korea:         { label: 'Korean Peninsula',           color: '#ff7ab6' },
  pacific:       { label: 'Western Pacific',            color: '#4cc3ff' },
  tv:            { label: 'Live news TV',               color: '#c79bff' },
};

export const zoneOf = (key) => CAMERA_ZONES[key] || { label: key || 'Live camera', color: '#00e5ff' };

export const CAMERA_KINDS = {
  webcam:   { badge: 'Live camera', note: 'Fixed public webcam.' },
  multicam: { badge: 'Multi-camera', note: 'Re-broadcast that rotates between several city cameras; the city on screen changes.' },
  tv:       { badge: 'Live TV', note: '24/7 news channel stream.' },
};
