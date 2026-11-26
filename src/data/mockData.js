// ─── Mock Data for Classroom Engagement Analysis System ───────────────────────

export const STUDENTS = [
  { id: 1,  name: 'Aisha Rahman',    seat: 'R1-C1', avatar: '👩', engagementScore: 87, attentionLevel: 'High',   gazeDirection: 'Forward', headPose: 'Upright', posture: 'Good',   faceVisible: true,  drowsy: false, talking: false, phoneDetected: false },
  { id: 2,  name: 'Bilal Hossain',   seat: 'R1-C2', avatar: '👨', engagementScore: 72, attentionLevel: 'Medium', gazeDirection: 'Board',   headPose: 'Slight tilt', posture: 'Fair',   faceVisible: true,  drowsy: false, talking: true,  phoneDetected: false },
  { id: 3,  name: 'Choudhury M.',    seat: 'R1-C3', avatar: '👦', engagementScore: 45, attentionLevel: 'Low',    gazeDirection: 'Down',    headPose: 'Bowed',   posture: 'Poor',   faceVisible: true,  drowsy: true,  talking: false, phoneDetected: false },
  { id: 4,  name: 'Dina Sultana',    seat: 'R2-C1', avatar: '👧', engagementScore: 93, attentionLevel: 'High',   gazeDirection: 'Forward', headPose: 'Upright', posture: 'Good',   faceVisible: true,  drowsy: false, talking: false, phoneDetected: false },
  { id: 5,  name: 'Emon Sheikh',     seat: 'R2-C2', avatar: '👨', engagementScore: 61, attentionLevel: 'Medium', gazeDirection: 'Side',    headPose: 'Turned',  posture: 'Fair',   faceVisible: true,  drowsy: false, talking: true,  phoneDetected: false },
  { id: 6,  name: 'Farhana Islam',   seat: 'R2-C3', avatar: '👩', engagementScore: 29, attentionLevel: 'Low',    gazeDirection: 'Down',    headPose: 'Bowed',   posture: 'Poor',   faceVisible: true,  drowsy: false, talking: false, phoneDetected: true  },
  { id: 7,  name: 'Golam Kibria',    seat: 'R3-C1', avatar: '👦', engagementScore: 78, attentionLevel: 'High',   gazeDirection: 'Board',   headPose: 'Upright', posture: 'Good',   faceVisible: true,  drowsy: false, talking: false, phoneDetected: false },
  { id: 8,  name: 'Hafsa Begum',     seat: 'R3-C2', avatar: '👧', engagementScore: 55, attentionLevel: 'Medium', gazeDirection: 'Forward', headPose: 'Upright', posture: 'Fair',   faceVisible: false, drowsy: false, talking: false, phoneDetected: false },
  { id: 9,  name: 'Imran Chowdhury', seat: 'R3-C3', avatar: '👨', engagementScore: 82, attentionLevel: 'High',   gazeDirection: 'Forward', headPose: 'Upright', posture: 'Good',   faceVisible: true,  drowsy: false, talking: false, phoneDetected: false },
  { id: 10, name: 'Jannat Akter',    seat: 'R4-C1', avatar: '👩', engagementScore: 38, attentionLevel: 'Low',    gazeDirection: 'Away',    headPose: 'Turned',  posture: 'Poor',   faceVisible: true,  drowsy: true,  talking: false, phoneDetected: false },
  { id: 11, name: 'Kamal Uddin',     seat: 'R4-C2', avatar: '👦', engagementScore: 70, attentionLevel: 'Medium', gazeDirection: 'Board',   headPose: 'Upright', posture: 'Good',   faceVisible: true,  drowsy: false, talking: false, phoneDetected: false },
  { id: 12, name: 'Lila Parvin',     seat: 'R4-C3', avatar: '👧', engagementScore: 90, attentionLevel: 'High',   gazeDirection: 'Forward', headPose: 'Upright', posture: 'Good',   faceVisible: true,  drowsy: false, talking: false, phoneDetected: false },
];

export const ENGAGEMENT_TIMELINE = [
  { time: '08:00', avg: 72, high: 85, low: 58 },
  { time: '08:10', avg: 78, high: 90, low: 62 },
  { time: '08:20', avg: 81, high: 93, low: 65 },
  { time: '08:30', avg: 75, high: 88, low: 55 },
  { time: '08:40', avg: 68, high: 82, low: 48 },
  { time: '08:50', avg: 63, high: 78, low: 42 },
  { time: '09:00', avg: 70, high: 84, low: 50 },
  { time: '09:10', avg: 76, high: 89, low: 58 },
  { time: '09:20', avg: 82, high: 94, low: 66 },
  { time: '09:30', avg: 79, high: 91, low: 61 },
  { time: '09:40', avg: 74, high: 87, low: 56 },
  { time: '09:50', avg: 69, high: 83, low: 51 },
];

export const ATTENTION_DISTRIBUTION = [
  { label: 'Highly Engaged', value: 42, color: '#10b981' },
  { label: 'Moderately Engaged', value: 33, color: '#f59e0b' },
  { label: 'Low Engagement', value: 25, color: '#ef4444' },
];

export const BEHAVIOR_EVENTS = [
  { id: 1, type: 'alert',   severity: 'high',   student: 'Farhana Islam',   event: 'Phone detected',           time: '09:48', icon: '📱' },
  { id: 2, type: 'alert',   severity: 'high',   student: 'Choudhury M.',    event: 'Drowsiness detected',      time: '09:45', icon: '😴' },
  { id: 3, type: 'alert',   severity: 'high',   student: 'Jannat Akter',    event: 'Sustained low engagement', time: '09:42', icon: '⚠️' },
  { id: 4, type: 'warning', severity: 'medium', student: 'Emon Sheikh',     event: 'Talking detected',         time: '09:38', icon: '💬' },
  { id: 5, type: 'warning', severity: 'medium', student: 'Bilal Hossain',   event: 'Gaze direction: Side',     time: '09:35', icon: '👁️' },
  { id: 6, type: 'info',    severity: 'low',    student: 'Class Average',   event: 'Engagement drop below 70', time: '09:30', icon: '📊' },
  { id: 7, type: 'info',    severity: 'low',    student: 'Hafsa Begum',     event: 'Face not visible',         time: '09:25', icon: '🔍' },
];

export const HEATMAP_DATA = (() => {
  const rows = 4; const cols = 6;
  return Array.from({ length: rows * cols }, (_, i) => {
    const student = STUDENTS[i % STUDENTS.length];
    return {
      row: Math.floor(i / cols),
      col: i % cols,
      value: student ? student.engagementScore : Math.floor(Math.random() * 100),
      studentId: student?.id,
    };
  });
})();

export const GAZE_DISTRIBUTION = [
  { direction: 'Forward / Board', pct: 48, color: '#10b981' },
  { direction: 'Down / Notes',    pct: 22, color: '#3b82f6' },
  { direction: 'Side / Away',     pct: 18, color: '#f59e0b' },
  { direction: 'Not Visible',     pct: 12, color: '#6b7280' },
];

export const POSTURE_DATA = [
  { label: 'Upright / Good',  value: 58, color: '#10b981' },
  { label: 'Slight Lean',     value: 27, color: '#f59e0b' },
  { label: 'Slouched / Poor', value: 15, color: '#ef4444' },
];

export const SESSION_INFO = {
  course: 'CSE 4201 – Computer Networks',
  teacher: 'Prof. Dr. Mahbub Rahman',
  room: 'Lab-301, CS Building',
  startTime: '08:00 AM',
  currentTime: '09:52 AM',
  duration: '112 min',
  totalStudents: 12,
  presentStudents: 11,
  sessionDate: 'Thursday, 5 November 2026',
};

export const WEEKLY_TREND = [
  { day: 'Mon', avg: 71 },
  { day: 'Tue', avg: 68 },
  { day: 'Wed', avg: 74 },
  { day: 'Thu', avg: 70 },
  { day: 'Fri', avg: 65 },
];

export const CV_METRICS = {
  fps: 24,
  detectedFaces: 11,
  totalStudents: 12,
  modelLatency: 42,  // ms
  confidence: 94.2,  // %
  frameDrops: 2,
  resolution: '1920×1080',
  model: 'YOLOv8-face + MediaPipe',
};
