import React, { useEffect, useState, useContext } from 'react';
import { useNavigate } from 'react-router-dom';
import { API_BASE_URL } from '../utils/api';
import { AuthContext } from '../context/AuthContext';

const RecentCourses = () => {
  const { user, logout } = useContext(AuthContext);
  const navigate = useNavigate();
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!user?.token) return;
    const fetchCourses = async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/api/courses?page=1&limit=5`, {
          headers: { Authorization: `Bearer ${user.token}` },
        });
        const data = await res.json();
        if (res.ok) {
          setCourses(data.courses || []);
        } else if (res.status === 401) {
          // Unauthorized – likely session expired
          logout();
          navigate('/login');
        } else {
          setError(data.message || 'Failed to load courses');
        }
      } catch (e) {
        setError('Network error while loading courses');
      } finally {
        setLoading(false);
      }
    };
    fetchCourses();
  }, [user, logout, navigate]);

  if (!user) return null;
  if (loading) return <div className="text-muted">Loading your courses…</div>;
  if (error) return <div className="auth-alert auth-alert--error">{error}</div>;
  const safeCourses = Array.isArray(courses) ? courses : [];
  if (safeCourses.length === 0) return <div className="text-muted">You have no courses yet. Generate one above.</div>;

  return (
    <div className="recent-courses" style={{ marginTop: '2rem' }}>
      <h2 className="section-title" style={{ marginBottom: '1rem' }}>Your Courses</h2>
      <ul style={{ listStyle: 'none', padding: 0 }}>
        {safeCourses.map((c) => {
          const completed = (c.completedLessons && c.completedLessons.length) || 0;
          const total = c.modules.reduce((sum, m) => sum + (m.lessons?.length || 0), 0);
          const progress = total ? Math.round((completed / total) * 100) : 0;
          // Determine next incomplete lesson for this course
          const getNextLessonPath = () => {
            if (!c.modules || c.modules.length === 0) return `/course/${c._id}`;
            for (let mIdx = 0; mIdx < c.modules.length; mIdx++) {
              const mod = c.modules[mIdx];
              if (!mod.lessons) continue;
              for (let lIdx = 0; lIdx < mod.lessons.length; lIdx++) {
                const key = `${mIdx}_${lIdx}`;
                if (!c.completedLessons || !c.completedLessons.includes(key)) {
                  return `/lesson/${c._id}/${mIdx}/${lIdx}`;
                }
              }
            }
            // All lessons completed – go to course overview
            return `/course/${c._id}`;
          };

          return (
            <li key={c._id} style={{ marginBottom: '1rem', padding: '1rem', border: '1px solid var(--border)', borderRadius: '8px', background: 'var(--card-bg)' }}>
              <h3 style={{ margin: 0 }}>{c.title}</h3>
              <p style={{ margin: '0.5rem 0', color: 'var(--text-muted)' }}>{c.description}</p>
              <div style={{ display: 'flex', alignItems: 'center', marginBottom: '0.5rem' }}>
                <div style={{ flexGrow: 1, height: '8px', background: '#e5e7eb', borderRadius: '4px', overflow: 'hidden', marginRight: '0.5rem' }}>
                  <div style={{ width: `${progress}%`, height: '100%', background: '#22c55e' }}></div>
                </div>
                <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>{progress}%</span>
              </div>
              <button
                className="btn-primary"
                onClick={() => navigate(getNextLessonPath())}
                style={{ fontSize: '0.9rem' }}
              >
                Continue
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

export default RecentCourses;
