export type AuthenticatedUser = {
  id: string;
  email: string;
  jti: string;
  tokenExpiresAt: number;
};

export type SignUpInput = {
  name?: string;
  email: string;
  password: string;
};

export type SignInInput = {
  email: string;
  password: string;
};

export type UserProfile = {
  id: string;
  email: string;
  name?: string;
  createdAt: Date;
};

export type AuthResult = {
  user: UserProfile;
  accessToken: string;
  tokenType: 'Bearer';
};
