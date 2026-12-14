// Vite alias for the offline bundle only; no real session or network credentials.
export const ClerkProvider = ({ children }: { children: unknown }) => children;
export const useUser = () => ({ isLoaded: true, isSignedIn: true, user: { firstName: "Test", lastName: "Global" } });
export const useAuth = () => ({
  isLoaded: true, isSignedIn: true, userId: "offline-user", sessionId: "offline-session",
  getToken: async () => null,
});
export const useClerk = () => ({});
export const UserButton = () => null;
export const SignIn = UserButton;
export const SignUp = UserButton;
