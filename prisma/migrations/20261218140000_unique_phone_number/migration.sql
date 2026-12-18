-- One account per phone number (NULLs are allowed many times).
CREATE UNIQUE INDEX "User_phoneNumber_key" ON "User"("phoneNumber");
