import { lazy } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { AppLayout, GuestOnly, RequireUser } from './layout/AppLayout';
import { HomePage } from './pages/HomePage';
import { NotFoundPage } from './pages/NotFoundPage';

const LoginPage = lazy(() => import('./pages/auth/LoginPage'));
const RegisterPage = lazy(() => import('./pages/auth/RegisterPage'));
const ForgotPasswordPage = lazy(() => import('./pages/auth/ForgotPasswordPage'));
const SetPasswordPage = lazy(() => import('./pages/auth/SetPasswordPage'));
const PlaygroundPage = lazy(() => import('./pages/PlaygroundPage'));
const DocumentsPage = lazy(() => import('./pages/documents/DocumentsPage'));
const DocumentPage = lazy(() => import('./pages/documents/DocumentPage'));
const TasksPage = lazy(() => import('./pages/tasks/TasksPage'));
const ProfilePage = lazy(() => import('./pages/ProfilePage'));
const AdminPage = lazy(() => import('./pages/admin/AdminPage'));
const MentorPage = lazy(() => import('./pages/mentor/MentorPage'));

const router = createBrowserRouter([
  {
    element: <AppLayout />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'playground', element: <PlaygroundPage /> },
      {
        element: <GuestOnly />,
        children: [
          { path: 'login', element: <LoginPage /> },
          { path: 'register', element: <RegisterPage /> },
          { path: 'forgot-password', element: <ForgotPasswordPage /> },
        ],
      },
      // Links from emails work whether or not someone is signed in on this browser.
      { path: 'complete-registration', element: <SetPasswordPage mode="register" /> },
      { path: 'reset-password', element: <SetPasswordPage mode="reset" /> },
      {
        element: <RequireUser />,
        children: [
          { path: 'documents', element: <DocumentsPage /> },
          { path: 'documents/:id', element: <DocumentPage /> },
          { path: 'tasks', element: <TasksPage /> },
          { path: 'profile', element: <ProfilePage /> },
        ],
      },
      {
        element: <RequireUser roles={['mentor', 'admin']} />,
        children: [{ path: 'mentor', element: <MentorPage /> }],
      },
      {
        element: <RequireUser roles={['admin']} />,
        children: [{ path: 'admin', element: <AdminPage /> }],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}
