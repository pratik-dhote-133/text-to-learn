import { createContext, useState, useEffect } from 'react';

export const AuthContext = createContext();

export const MAX_GUEST_COURSES = 2;

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [guestCourseCount, setGuestCourseCount] = useState(0);

  useEffect(() => {
    // Check if user is logged in
    const userInfo = localStorage.getItem('userInfo');
    if (userInfo) {
      try {
        const parsed = JSON.parse(userInfo);
        if (parsed && parsed.token && typeof parsed.token === 'string') {
          setUser(parsed);
          if (typeof parsed.guestCoursesGenerated === 'number') {
            setGuestCourseCount(parsed.guestCoursesGenerated);
          }
        } else {
          localStorage.removeItem('userInfo');
        }
      } catch (err) {
        localStorage.removeItem('userInfo');
      }
    }
    setLoading(false);
  }, []);

  const login = (userData) => {
    setUser(userData);
    setGuestCourseCount(typeof userData?.guestCoursesGenerated === 'number' ? userData.guestCoursesGenerated : 0);
    localStorage.setItem('userInfo', JSON.stringify(userData));
  };

  const logout = () => {
    setUser(null);
    setGuestCourseCount(0);
    localStorage.removeItem('userInfo');
  };

  const isGuest = user?.authProvider === 'guest' || Boolean(user?.isGuest);

  return (
    <AuthContext.Provider value={{ user, login, logout, loading, isGuest, guestCourseCount, setGuestCourseCount }}>
      {children}
    </AuthContext.Provider>
  );
};
