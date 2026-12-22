PRAGMA defer_foreign_keys=TRUE;
CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      avatar_url TEXT,
      phone TEXT,
      upi_id TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
INSERT INTO "users" ("id","full_name","email","password_hash","avatar_url","phone","upi_id","is_demo","created_at","updated_at") VALUES(1,'Arzoo Hanagi','arzooshanagi@gmail.com','faed95bf8717f9034eb362d8e30d70ff:4515e5b38029685a79df260044e8cdaa5cb582fa1316ed0db31c00b40dd3497c731f07ea2710a9a14e96ec2f6d35c35d35358064cd0c495a66570f9b5fd028dc',NULL,NULL,NULL,0,'2026-11-21 08:05:03','2026-11-21 08:05:03');
INSERT INTO "users" ("id","full_name","email","password_hash","avatar_url","phone","upi_id","is_demo","created_at","updated_at") VALUES(2,'Afra Sayed','arzoohanagi@gmail.com','501729033db0a6658d5b8b25e39060d3:cb98e349bfc4c12b4748c138e10dc58ca3f015d6088301a18ea6e4730009bd795175b79d1a0c692fe7a3b69b86593ec39e29ec40df2bf3824f4c45e222a4b059',NULL,NULL,NULL,0,'2026-11-22 06:38:58','2026-11-22 06:38:58');
INSERT INTO "users" ("id","full_name","email","password_hash","avatar_url","phone","upi_id","is_demo","created_at","updated_at") VALUES(3,'Nagesh P','nageshp2521@gmail.com','763919fd2ae02680d9662504429b0179:9ed0c64d82fc67644f42802691f4ac0149d2ecbe1168623459f1718f15062026e18d1e8ad1fb19399b6677d6e9621c31e46abe9da4fe4b7316269f1de518d05d',NULL,NULL,NULL,0,'2026-11-22 12:39:10','2026-11-22 12:39:10');
INSERT INTO "users" ("id","full_name","email","password_hash","avatar_url","phone","upi_id","is_demo","created_at","updated_at") VALUES(4,'Reshma Hanagi','hanagireshma@gmail.com','a4a5985ecb2774610c9be08011024e6a:00073becf651eb0593bf919f14accebbe1786a830d5bb8093c5c8fddbca63b634f4c64fcd058f257765cc350de1d249fae6ecdb71bc84913776098aa69e6b3af',NULL,NULL,NULL,0,'2026-11-24 01:56:00','2026-11-24 01:56:00');
INSERT INTO "users" ("id","full_name","email","password_hash","avatar_url","phone","upi_id","is_demo","created_at","updated_at") VALUES(5,'Virus','mishalfds7@gmail.com','df62cb3c131bf510babda4c4df3c142f:23a44a865613077a4f6b44067a89ebd647942439c1c3425618c9f24697d3a991c3a0cbb34d417269ae487fa1778017bb14eadc694a782beeed62adb14db9a020',NULL,NULL,NULL,0,'2026-11-24 03:55:45','2026-11-24 03:55:45');
INSERT INTO "users" ("id","full_name","email","password_hash","avatar_url","phone","upi_id","is_demo","created_at","updated_at") VALUES(6,'Dishant Talekar','dishant.talekar@gmail.com','0335ab66c4e7091349790b1855867b33:35118a35934d9539e0ad57003505f83e82a24b1f43100f97cea17db649130f95b416eb76b475b015f52dfa0417519f3119d7b868854b69982b9fd1c5be4a36af',NULL,'+918867278565',NULL,0,'2026-11-25 11:37:54','2026-11-25 11:37:54');
INSERT INTO "users" ("id","full_name","email","password_hash","avatar_url","phone","upi_id","is_demo","created_at","updated_at") VALUES(7,'Amaan Husain','amaanhusain401@gmail.com','21379105f0d9416d5dc5145c06ee9495:a9510b65def12a0447babc48c32a112113e69734172194336d0178cd8e6c04166e6a4b2293f776ba6c2497323379ad794c6ce78304e9219f6e620f6cd484eb25',NULL,NULL,NULL,0,'2026-12-10 01:00:16','2026-12-10 01:00:16');
INSERT INTO "users" ("id","full_name","email","password_hash","avatar_url","phone","upi_id","is_demo","created_at","updated_at") VALUES(8,'Asfiya Khan','khanasfiya200@gmail.com','96acc82b6f6de6985178e3b1f0807586:fcc1eb2fe360b61790afe7d8c4ed39179b0f6d5e73509110509dcdbf47936cbe0388b423b572704ea5cba3ff934683494363f2f4b3f21ce078857365916144b3',NULL,NULL,NULL,0,'2026-12-10 05:20:26','2026-12-10 05:20:26');
CREATE TABLE user_preferences (
      user_id INTEGER PRIMARY KEY,
      currency TEXT NOT NULL DEFAULT 'INR',
      theme TEXT NOT NULL DEFAULT 'daylight',
      email_notifications INTEGER NOT NULL DEFAULT 1,
      settlement_alerts INTEGER NOT NULL DEFAULT 1,
      onboarding_completed INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
INSERT INTO "user_preferences" ("user_id","currency","theme","email_notifications","settlement_alerts","onboarding_completed","updated_at") VALUES(1,'INR','daylight',1,1,1,'2026-11-21 08:05:05');
INSERT INTO "user_preferences" ("user_id","currency","theme","email_notifications","settlement_alerts","onboarding_completed","updated_at") VALUES(2,'INR','daylight',1,1,1,'2026-11-22 06:39:06');
INSERT INTO "user_preferences" ("user_id","currency","theme","email_notifications","settlement_alerts","onboarding_completed","updated_at") VALUES(3,'INR','daylight',1,1,1,'2026-11-22 12:39:14');
INSERT INTO "user_preferences" ("user_id","currency","theme","email_notifications","settlement_alerts","onboarding_completed","updated_at") VALUES(4,'INR','daylight',1,1,1,'2026-11-24 01:56:03');
INSERT INTO "user_preferences" ("user_id","currency","theme","email_notifications","settlement_alerts","onboarding_completed","updated_at") VALUES(5,'INR','daylight',1,1,1,'2026-11-24 03:55:51');
INSERT INTO "user_preferences" ("user_id","currency","theme","email_notifications","settlement_alerts","onboarding_completed","updated_at") VALUES(6,'INR','daylight',1,1,1,'2026-11-25 11:38:04');
INSERT INTO "user_preferences" ("user_id","currency","theme","email_notifications","settlement_alerts","onboarding_completed","updated_at") VALUES(7,'INR','daylight',1,1,1,'2026-12-10 01:06:35');
INSERT INTO "user_preferences" ("user_id","currency","theme","email_notifications","settlement_alerts","onboarding_completed","updated_at") VALUES(8,'INR','daylight',1,1,1,'2026-12-10 05:20:31');
CREATE TABLE sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL,
      remember_me INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
INSERT INTO "sessions" ("id","token_hash","user_id","remember_me","expires_at","created_at") VALUES(2,'b374ab9277c972641ffbf36bb3ad8268b7ffd7b3f1dd27794b7732c22a62466e',1,1,'2026-12-22 05:24:03','2026-11-22 05:24:03');
INSERT INTO "sessions" ("id","token_hash","user_id","remember_me","expires_at","created_at") VALUES(6,'5966cecb09943602d5b5e86fab4ba3605c08c3464449a290e473556b981525bb',1,1,'2026-12-22 06:41:52','2026-11-22 06:41:52');
INSERT INTO "sessions" ("id","token_hash","user_id","remember_me","expires_at","created_at") VALUES(7,'a4536a2d7145dfd72e4081f77eff1c5ddb7472d6ea33a7c10ad3f815f0ec1449',3,0,'2026-11-23 12:39:10','2026-11-22 12:39:10');
INSERT INTO "sessions" ("id","token_hash","user_id","remember_me","expires_at","created_at") VALUES(9,'fb92a210b3cb5077c3cb292fa73e260f779590fca9a30d8e61c8e5555b1950a1',4,0,'2026-11-25 01:56:00','2026-11-24 01:56:00');
INSERT INTO "sessions" ("id","token_hash","user_id","remember_me","expires_at","created_at") VALUES(10,'7085bc4e776654ea81cfcc994691d26ffba851710230ae1a677049ecbc5db191',5,0,'2026-11-25 03:55:45','2026-11-24 03:55:45');
INSERT INTO "sessions" ("id","token_hash","user_id","remember_me","expires_at","created_at") VALUES(12,'66374ea3b766c0bec9d89bd70546c62015bb27ec88234446ed6ad835b389cc26',6,0,'2026-11-26 11:37:54','2026-11-25 11:37:54');
INSERT INTO "sessions" ("id","token_hash","user_id","remember_me","expires_at","created_at") VALUES(16,'b76aeb4cf2e93bc8dff295301ff4c70eb27dd8b38eabdfac15af493dcba06acd',1,1,'2027-01-08 10:29:29','2026-12-09 10:29:29');
INSERT INTO "sessions" ("id","token_hash","user_id","remember_me","expires_at","created_at") VALUES(18,'27734e14deb452371230fcc133be72bbb2ca713fac0cba18295a89349c621eb2',4,1,'2027-01-08 10:51:17','2026-12-09 10:51:17');
INSERT INTO "sessions" ("id","token_hash","user_id","remember_me","expires_at","created_at") VALUES(19,'275c91e33e68597ef1528c92c4e35ac6f904cf13c69e09904d335b50131fbe5b',4,1,'2027-01-08 10:51:19','2026-12-09 10:51:19');
INSERT INTO "sessions" ("id","token_hash","user_id","remember_me","expires_at","created_at") VALUES(20,'1b8d627cf468f0ac5e42234940af70dc2cf1cf17b512a0e0d5f400aff2b087c1',7,0,'2026-12-11 01:00:17','2026-12-10 01:00:17');
INSERT INTO "sessions" ("id","token_hash","user_id","remember_me","expires_at","created_at") VALUES(21,'a749f80655276b916343363f962cb393cf07258a06d86a845949468024010c3f',8,0,'2026-12-11 05:20:26','2026-12-10 05:20:26');
INSERT INTO "sessions" ("id","token_hash","user_id","remember_me","expires_at","created_at") VALUES(22,'2ce742d6e89e80322126ad80262e74e7f3359ec6bc52ff56835b80f447450951',1,1,'2027-01-09 05:32:03','2026-12-10 05:32:03');
INSERT INTO "sessions" ("id","token_hash","user_id","remember_me","expires_at","created_at") VALUES(23,'a5d290364f643535a6fd73f0ef571f5baa894475c894316a6d994e7837fc0c9c',1,1,'2027-01-15 04:39:32','2026-12-16 04:39:32');
CREATE TABLE password_resets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      used INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
CREATE TABLE groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      category TEXT NOT NULL DEFAULT 'Friends',
      cover_color TEXT NOT NULL DEFAULT '#065F46',
      created_by INTEGER NOT NULL,
      is_archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT
    );
INSERT INTO "groups" ("id","name","description","category","cover_color","created_by","is_archived","created_at","updated_at") VALUES(1,'Goa trip','','Friends','#065F46',1,0,'2026-11-21 08:36:35','2026-11-22 06:48:07');
INSERT INTO "groups" ("id","name","description","category","cover_color","created_by","is_archived","created_at","updated_at") VALUES(2,'friends','','Friends','#065F46',1,0,'2026-11-21 14:09:47','2026-11-21 14:09:47');
INSERT INTO "groups" ("id","name","description","category","cover_color","created_by","is_archived","created_at","updated_at") VALUES(3,'Test group','','Friends','#065F46',4,0,'2026-11-24 01:57:15','2026-11-24 01:57:15');
INSERT INTO "groups" ("id","name","description","category","cover_color","created_by","is_archived","created_at","updated_at") VALUES(4,'Frnd circle','','Friends','#0D9488',6,0,'2026-11-25 11:39:52','2026-11-25 11:39:52');
INSERT INTO "groups" ("id","name","description","category","cover_color","created_by","is_archived","created_at","updated_at") VALUES(5,'Goa trip','Overall Trip Expenses','Friends','#065F46',1,0,'2026-12-09 10:40:47','2026-12-09 10:40:47');
INSERT INTO "groups" ("id","name","description","category","cover_color","created_by","is_archived","created_at","updated_at") VALUES(6,'Goa trip','Overall trip expenses','Friends','#065F46',1,0,'2026-12-09 10:44:34','2026-12-09 12:02:13');
INSERT INTO "groups" ("id","name","description","category","cover_color","created_by","is_archived","created_at","updated_at") VALUES(7,'Trip to Mysore','','Friends','#065F46',1,0,'2026-12-09 12:22:59','2026-12-09 12:22:59');
INSERT INTO "groups" ("id","name","description","category","cover_color","created_by","is_archived","created_at","updated_at") VALUES(8,'Restaurant Bill','','Friends','#065F46',1,0,'2026-12-09 12:42:02','2026-12-09 12:49:39');
INSERT INTO "groups" ("id","name","description","category","cover_color","created_by","is_archived","created_at","updated_at") VALUES(9,'Restaurant dinner','','Friends','#065F46',1,0,'2026-12-09 14:34:45','2026-12-09 14:34:45');
INSERT INTO "groups" ("id","name","description","category","cover_color","created_by","is_archived","created_at","updated_at") VALUES(10,'Expense split','','Friends','#065F46',1,0,'2026-12-10 00:55:47','2026-12-10 01:05:46');
INSERT INTO "groups" ("id","name","description","category","cover_color","created_by","is_archived","created_at","updated_at") VALUES(11,'Expense Entries','','Friends','#065F46',1,0,'2026-12-10 01:11:22','2026-12-10 01:17:33');
INSERT INTO "groups" ("id","name","description","category","cover_color","created_by","is_archived","created_at","updated_at") VALUES(12,'coorg','','Friends','#065F46',8,0,'2026-12-10 05:20:44','2026-12-10 05:20:44');
CREATE TABLE group_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
      joined_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (group_id, user_id),
      FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
INSERT INTO "group_members" ("id","group_id","user_id","role","joined_at") VALUES(1,1,1,'admin','2026-11-21 08:36:35');
INSERT INTO "group_members" ("id","group_id","user_id","role","joined_at") VALUES(2,2,1,'admin','2026-11-21 14:09:47');
INSERT INTO "group_members" ("id","group_id","user_id","role","joined_at") VALUES(3,3,4,'admin','2026-11-24 01:57:15');
INSERT INTO "group_members" ("id","group_id","user_id","role","joined_at") VALUES(4,1,5,'admin','2026-11-24 03:55:48');
INSERT INTO "group_members" ("id","group_id","user_id","role","joined_at") VALUES(5,4,6,'admin','2026-11-25 11:39:52');
INSERT INTO "group_members" ("id","group_id","user_id","role","joined_at") VALUES(6,5,1,'admin','2026-12-09 10:40:47');
INSERT INTO "group_members" ("id","group_id","user_id","role","joined_at") VALUES(7,6,1,'admin','2026-12-09 10:44:35');
INSERT INTO "group_members" ("id","group_id","user_id","role","joined_at") VALUES(8,6,4,'member','2026-12-09 10:51:19');
INSERT INTO "group_members" ("id","group_id","user_id","role","joined_at") VALUES(9,7,1,'admin','2026-12-09 12:22:59');
INSERT INTO "group_members" ("id","group_id","user_id","role","joined_at") VALUES(10,7,4,'member','2026-12-09 12:24:03');
INSERT INTO "group_members" ("id","group_id","user_id","role","joined_at") VALUES(11,8,1,'admin','2026-12-09 12:42:02');
INSERT INTO "group_members" ("id","group_id","user_id","role","joined_at") VALUES(12,8,4,'member','2026-12-09 12:43:30');
INSERT INTO "group_members" ("id","group_id","user_id","role","joined_at") VALUES(13,9,1,'admin','2026-12-09 14:34:45');
INSERT INTO "group_members" ("id","group_id","user_id","role","joined_at") VALUES(14,10,1,'admin','2026-12-10 00:55:47');
INSERT INTO "group_members" ("id","group_id","user_id","role","joined_at") VALUES(15,10,7,'member','2026-12-10 01:00:17');
INSERT INTO "group_members" ("id","group_id","user_id","role","joined_at") VALUES(16,11,1,'admin','2026-12-10 01:11:22');
INSERT INTO "group_members" ("id","group_id","user_id","role","joined_at") VALUES(17,11,7,'member','2026-12-10 01:11:59');
INSERT INTO "group_members" ("id","group_id","user_id","role","joined_at") VALUES(18,12,8,'admin','2026-12-10 05:20:45');
CREATE TABLE invitations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL,
      invited_by INTEGER NOT NULL,
      invitee_email TEXT,
      invitee_phone TEXT,
      channel TEXT NOT NULL DEFAULT 'link' CHECK (channel IN ('qr', 'email', 'whatsapp', 'phone', 'link')),
      token TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'revoked', 'expired')),
      delivery_status TEXT NOT NULL DEFAULT 'pending' CHECK (delivery_status IN ('pending', 'sent', 'not_configured', 'failed', 'manual_share')),
      delivery_error TEXT,
      accepted_by_user_id INTEGER,
      accepted_at TEXT,
      declined_at TEXT,
      last_sent_at TEXT,
      max_uses INTEGER NOT NULL DEFAULT 10,
      use_count INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE,
      FOREIGN KEY (invited_by) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (accepted_by_user_id) REFERENCES users(id) ON DELETE SET NULL
    );
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(1,1,1,NULL,'+917019357734','whatsapp','d15df6fbaf6c8e3be82cfeb8527650f53e7ecc5e0d1b61f5','pending','manual_share',NULL,NULL,NULL,NULL,'2026-11-24 01:07:17',1,0,'2026-12-08 01:07:17','2026-11-21 08:39:53');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(2,1,1,NULL,NULL,'link','0a78cbb479936d87e1896ad9bb97c05ccf79731c4ba1587bfd8ad4bb942062b2','pending','manual_share',NULL,NULL,NULL,NULL,'2026-11-24 01:05:51',10,0,'2026-12-08 01:05:51','2026-11-24 01:05:51');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(3,1,1,'hanagireshma@gmail.com',NULL,'email','591c52796b9d7cfbdc391bd94ac3f747384f1d2b4d3408b757ed0fc6714aeeb5','pending','sent',NULL,NULL,NULL,NULL,'2026-11-24 01:06:17',1,0,'2026-12-08 01:06:17','2026-11-24 01:06:17');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(4,1,1,NULL,'+916361398611','whatsapp','39494d01d2e9ffc171609db93e82e95a0ba239da29238bedd91af01f9ad115e3','pending','manual_share',NULL,NULL,NULL,NULL,'2026-11-24 01:10:03',1,0,'2026-12-08 01:10:03','2026-11-24 01:10:03');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(5,2,1,NULL,NULL,'link','4856694983ed99db678f86cd46a803cd966e74311ad148c590d0c4f9fccdb495','pending','manual_share',NULL,NULL,NULL,NULL,'2026-11-24 01:14:02',10,0,'2026-12-08 01:14:02','2026-11-24 01:14:02');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(6,2,1,NULL,'+916361398611','whatsapp','49de48bb0415243c3cd33fa0f633617021b680fdf3fc4650d6aee793836b9c04','pending','manual_share',NULL,NULL,NULL,NULL,'2026-11-24 01:14:26',1,0,'2026-12-08 01:14:26','2026-11-24 01:14:26');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(7,3,4,NULL,NULL,'link','4d6d5b91c8db7a08c48641270ece4b636532659fec8c804dc969683a364b5f66','pending','manual_share',NULL,NULL,NULL,NULL,'2026-11-24 01:58:44',10,0,'2026-12-08 01:58:44','2026-11-24 01:58:44');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(8,3,4,'arzooshanagi@gmail.com',NULL,'email','ad9ee893625bd17a3e71e0977533921e4738c63ece05c3e20f96bba08e1957da','pending','sent',NULL,NULL,NULL,NULL,'2026-11-24 01:59:12',1,0,'2026-12-08 01:59:12','2026-11-24 01:59:12');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(9,3,4,NULL,'+917019357734','whatsapp','29ebdc2a972375939467d808d753904cfe5e0d217dba28ea1c623418cbb574f7','pending','manual_share',NULL,NULL,NULL,NULL,'2026-11-24 01:59:35',1,0,'2026-12-08 01:59:35','2026-11-24 01:59:35');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(10,1,1,NULL,'+919916166722','whatsapp','858a5d41b8fe8c91d44eb92af79a9f715ec7f4043bb894744d60a5be9649fe6f','pending','manual_share',NULL,NULL,NULL,NULL,'2026-11-24 03:31:26',1,0,'2026-12-08 03:31:26','2026-11-24 03:31:26');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(11,1,1,NULL,'+918453037228','whatsapp','c96d549995c6f4df0f1095c70b335eff4523509d85e507ed78794383d68206df','pending','manual_share',NULL,NULL,NULL,NULL,'2026-11-24 03:52:36',1,0,'2026-12-08 03:52:36','2026-11-24 03:52:36');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(12,2,1,NULL,'+918867278565','whatsapp','17402601caee2bed69e9cd28ea33a2925844563fb515f31bd1dc72497a447aef','pending','manual_share',NULL,NULL,NULL,NULL,'2026-11-26 02:49:53',1,0,'2026-12-10 02:49:53','2026-11-26 02:49:53');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(13,2,1,'hanagireshma@gmail.com',NULL,'email','491f7ab4fb63065c25fe7c827d35f96995155b9b8df7ccd139cc19a18e3a2804','pending','sent',NULL,NULL,NULL,NULL,'2026-11-28 07:08:21',1,0,'2026-12-12 07:08:21','2026-11-28 07:08:21');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(14,2,1,'amaanhusain401@gmail.com',NULL,'email','3248f89a64b64fde9acc3010c32d6687fbe441c1393443cc1a8be19e92177a6b','pending','sent',NULL,NULL,NULL,NULL,'2026-11-28 07:10:55',1,0,'2026-12-12 07:10:55','2026-11-28 07:10:55');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(15,1,1,NULL,'+917019357734','whatsapp','bdd198b7c0cbd180faf950bbb258887d4f676cf076fc397551037a393e89fba2','pending','manual_share',NULL,NULL,NULL,NULL,'2026-12-08 23:50:16',1,0,'2026-12-22 23:50:16','2026-12-08 23:50:16');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(16,1,1,NULL,NULL,'whatsapp','9ccbfe041eb73db7d5c60e67d6b9ab2c5af518f3061544717ec15c999243d1cc','pending','manual_share',NULL,NULL,NULL,NULL,NULL,10,0,'2026-12-23 10:31:42','2026-12-09 10:31:42');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(17,5,1,NULL,NULL,'qr','894b46b03d1c8d65ceb927d9aa13482164b16247a9ca0ecfc4a550e73f46929c','pending','manual_share',NULL,NULL,NULL,NULL,NULL,25,0,'2026-12-23 10:41:00','2026-12-09 10:41:00');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(18,6,1,NULL,NULL,'qr','1a953e2eca2345c2692aa0cd7ff01f38a0f96aeff3d40ad72b2b7abaea39fc69','pending','manual_share',NULL,NULL,NULL,NULL,NULL,25,0,'2026-12-23 10:44:49','2026-12-09 10:44:50');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(19,6,1,NULL,NULL,'whatsapp','f7834871da7e87212ad110de4c8c41aa0e89b78cba498a55f8f02d522d087f20','pending','manual_share',NULL,NULL,NULL,NULL,NULL,10,0,'2026-12-23 10:45:17','2026-12-09 10:45:17');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(20,7,1,NULL,NULL,'qr','aab6dba4c36f4a746133d88ca1f07b75acfe6b45e7673da891c6f2a5e42deb79','pending','manual_share',NULL,NULL,NULL,NULL,NULL,25,0,'2026-12-23 12:23:16','2026-12-09 12:23:16');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(21,7,1,NULL,NULL,'whatsapp','c424a7fa8bc3f0395ea180081b1626c695068fe500b02bbf25d4eb6979f72054','pending','manual_share',NULL,4,'2026-12-09 12:24:03',NULL,NULL,10,1,'2026-12-23 12:23:22','2026-12-09 12:23:22');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(22,8,1,NULL,NULL,'qr','1ca11bf1d4913fea54181540646576a0b8f371bdd09af044f5e4ddc4629be270','pending','manual_share',NULL,NULL,NULL,NULL,NULL,25,0,'2026-12-23 12:42:09','2026-12-09 12:42:09');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(23,8,1,NULL,NULL,'whatsapp','52e329807a95296f9b426a4e9f887c90b52457daace0eea1c7cd530202cfc238','pending','manual_share',NULL,4,'2026-12-09 12:43:30',NULL,NULL,10,1,'2026-12-23 12:42:16','2026-12-09 12:42:16');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(24,9,1,NULL,NULL,'link','edb7238b569e01abe8850bdf1ece3b013eca46b35af93aa26827d33e0f7058c6','pending','manual_share',NULL,NULL,NULL,NULL,'2026-12-09 14:48:17',10,0,'2026-12-23 14:48:16','2026-12-09 14:34:55');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(25,2,1,NULL,NULL,'link','547590c5e389fcebc3dc51eb0219012440bbc82f711e3abb78dfdf1ea798a148','pending','manual_share',NULL,NULL,NULL,NULL,'2026-12-09 14:38:16',10,0,'2026-12-23 14:38:16','2026-12-09 14:38:16');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(26,9,1,NULL,NULL,'whatsapp','e6aac6b2ac6b86523281065adfc61810d932443ce219394bf5ece874b7511fe3','pending','manual_share',NULL,NULL,NULL,NULL,NULL,10,0,'2026-12-23 15:26:20','2026-12-09 15:26:20');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(27,10,1,NULL,NULL,'qr','4fe656b0b204c26bf23bdcf6d7e7f4f03a48333a52a33b5d746e9627dc9172ad','pending','manual_share',NULL,NULL,NULL,NULL,NULL,25,0,'2026-12-24 00:56:00','2026-12-10 00:56:00');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(28,10,1,NULL,NULL,'whatsapp','d991b9c7310d583a9915900b49d742a556c1b082d32fda737c0494564fe500fe','pending','manual_share',NULL,NULL,NULL,NULL,NULL,10,0,'2026-12-24 00:56:14','2026-12-10 00:56:14');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(29,11,1,NULL,NULL,'qr','9456788c88e7096c3b92860e137cb2d48d6c3fa94df0721b1c8af21a327a20f3','pending','manual_share',NULL,7,'2026-12-10 01:11:59',NULL,NULL,25,1,'2026-12-24 01:11:37','2026-12-10 01:11:37');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(30,12,8,NULL,NULL,'qr','44256caa230c372bdfa1a789962c392ffa60c8cf84b1b70a73afe8aa8ab5f16e','pending','manual_share',NULL,NULL,NULL,NULL,NULL,25,0,'2026-12-24 05:32:16','2026-12-10 05:32:16');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(31,12,8,NULL,NULL,'whatsapp','00eff5511045ea3dc35672e31920f04ad14ec6c5963d4d0c1428a5d755b1b3ea','pending','manual_share',NULL,NULL,NULL,NULL,NULL,10,0,'2026-12-24 05:32:22','2026-12-10 05:32:22');
INSERT INTO "invitations" ("id","group_id","invited_by","invitee_email","invitee_phone","channel","token","status","delivery_status","delivery_error","accepted_by_user_id","accepted_at","declined_at","last_sent_at","max_uses","use_count","expires_at","created_at") VALUES(32,11,1,NULL,NULL,'whatsapp','adfdc7827424d8bf68cc43eedb5670d351e8d55dedbf9fd49c0a1293fedff55b','pending','manual_share',NULL,NULL,NULL,NULL,NULL,10,0,'2026-12-24 05:34:48','2026-12-10 05:34:48');
CREATE TABLE guest_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT NOT NULL UNIQUE,
      invitation_id INTEGER NOT NULL,
      group_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')), guest_member_id INTEGER REFERENCES guest_members(id) ON DELETE SET NULL,
      FOREIGN KEY (invitation_id) REFERENCES invitations(id) ON DELETE CASCADE,
      FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE
    );
INSERT INTO "guest_sessions" ("id","token_hash","invitation_id","group_id","expires_at","created_at","guest_member_id") VALUES(1,'32e452a55025325607659f36fb74a8688929ed461eea1f3f9ca6019695789b3c',1,1,'2026-11-24 01:38:04','2026-11-24 01:08:04',NULL);
INSERT INTO "guest_sessions" ("id","token_hash","invitation_id","group_id","expires_at","created_at","guest_member_id") VALUES(2,'052fc24aaa24d82bdb9aa80de22e9ea9277c6f29edcdb42c8ab481ad87a2a6dc',4,1,'2026-11-24 01:44:22','2026-11-24 01:14:22',1);
INSERT INTO "guest_sessions" ("id","token_hash","invitation_id","group_id","expires_at","created_at","guest_member_id") VALUES(3,'f31d54cb5fcb23410e2208389d3a7c5e86092a7cfdbe53353d61b8d3aa967362',10,1,'2026-11-24 04:01:55','2026-11-24 03:31:55',2);
INSERT INTO "guest_sessions" ("id","token_hash","invitation_id","group_id","expires_at","created_at","guest_member_id") VALUES(4,'0e76307ee11190756a8e87726262b73f4a6cdda6837c3e78b556e66f6d6d03bd',11,1,'2026-11-24 04:23:41','2026-11-24 03:53:41',3);
INSERT INTO "guest_sessions" ("id","token_hash","invitation_id","group_id","expires_at","created_at","guest_member_id") VALUES(5,'adfc58694f2975477ffb7601ab92cd9ee0dd86b2dd94b3157a8e223d664b9724',4,1,'2026-11-27 04:57:40','2026-11-27 04:27:40',NULL);
INSERT INTO "guest_sessions" ("id","token_hash","invitation_id","group_id","expires_at","created_at","guest_member_id") VALUES(6,'7cf7aa9d961d5beaf7f6882ac59b9d7eaae0c5452a6e7cd891a409be1351fdc4',4,1,'2026-11-27 20:10:18','2026-11-27 19:40:18',NULL);
INSERT INTO "guest_sessions" ("id","token_hash","invitation_id","group_id","expires_at","created_at","guest_member_id") VALUES(7,'6887b71c013c57652143d541f9dd7393fb93e047e8920f3c6c76f1038f286c0f',15,1,'2026-12-09 00:20:29','2026-12-08 23:50:29',NULL);
INSERT INTO "guest_sessions" ("id","token_hash","invitation_id","group_id","expires_at","created_at","guest_member_id") VALUES(8,'933ce25cad4977bfdd9ca4dce426cb3d9d7f1cb834ba7a38a26b5cb0f26ebf4a',19,6,'2026-12-09 11:18:03','2026-12-09 10:48:03',4);
INSERT INTO "guest_sessions" ("id","token_hash","invitation_id","group_id","expires_at","created_at","guest_member_id") VALUES(9,'287d2f8f9d5e1f450dd4d1eaf2a8c45d0896a10f1719020f6a8924ac1947a91a',21,7,'2026-12-09 12:53:52','2026-12-09 12:23:52',NULL);
INSERT INTO "guest_sessions" ("id","token_hash","invitation_id","group_id","expires_at","created_at","guest_member_id") VALUES(10,'8b4d71283816985f4410e69509dcce84a81aafca954aed77978aa61c210c9e90',23,8,'2026-12-09 13:13:25','2026-12-09 12:43:25',NULL);
INSERT INTO "guest_sessions" ("id","token_hash","invitation_id","group_id","expires_at","created_at","guest_member_id") VALUES(11,'d0bef103a30979e49caf10a7342cd69e0534b33127a3a0cbce84aece261dcd01',19,6,'2026-12-09 14:07:10','2026-12-09 13:37:10',NULL);
INSERT INTO "guest_sessions" ("id","token_hash","invitation_id","group_id","expires_at","created_at","guest_member_id") VALUES(12,'e0bc3495991158e74d06521785aee57d2a71e79927efb28866ea2539d3695467',23,8,'2026-12-09 14:21:32','2026-12-09 13:51:32',NULL);
INSERT INTO "guest_sessions" ("id","token_hash","invitation_id","group_id","expires_at","created_at","guest_member_id") VALUES(13,'a346f35b2c2d5fe464fe3e21131968e2a08eac79b0cc89c771cd0f684f63046a',26,9,'2026-12-09 15:57:07','2026-12-09 15:27:07',5);
INSERT INTO "guest_sessions" ("id","token_hash","invitation_id","group_id","expires_at","created_at","guest_member_id") VALUES(14,'77b2e3382cc512ede234103979c4332f615848812836aeda13ef8eedb53f3df7',28,10,'2026-12-10 01:27:40','2026-12-10 00:57:40',6);
INSERT INTO "guest_sessions" ("id","token_hash","invitation_id","group_id","expires_at","created_at","guest_member_id") VALUES(15,'3c43aa5a924a864985bbfdbba223195b8f2f7b03c09aea08b872fd12551412b5',29,11,'2026-12-10 01:41:54','2026-12-10 01:11:54',NULL);
CREATE TABLE expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL,
      paid_by_user_id INTEGER NOT NULL,
      created_by_user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      category TEXT NOT NULL DEFAULT 'Food',
      split_method TEXT NOT NULL CHECK (split_method IN ('equal', 'exact', 'percentage', 'shares', 'itemized')),
      subtotal_paise INTEGER NOT NULL CHECK (subtotal_paise >= 0),
      tax_paise INTEGER NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
      tip_paise INTEGER NOT NULL DEFAULT 0 CHECK (tip_paise >= 0),
      discount_paise INTEGER NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
      total_paise INTEGER NOT NULL CHECK (total_paise > 0),
      currency TEXT NOT NULL DEFAULT 'INR',
      expense_date TEXT NOT NULL,
      receipt_data_url TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')), archived_at TEXT, archived_by_user_id INTEGER REFERENCES users(id) ON DELETE RESTRICT, archive_reason TEXT, financial_operation_id INTEGER
  REFERENCES group_legacy_financial_operations(id) ON DELETE RESTRICT, version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE,
      FOREIGN KEY (paid_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
      FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
    );
INSERT INTO "expenses" ("id","group_id","paid_by_user_id","created_by_user_id","title","description","notes","category","split_method","subtotal_paise","tax_paise","tip_paise","discount_paise","total_paise","currency","expense_date","receipt_data_url","created_at","updated_at","archived_at","archived_by_user_id","archive_reason","financial_operation_id","version") VALUES(1,1,1,1,'Trip to goa','','','Travel','itemized',250000,34300,3300,4496,283104,'INR','2026-11-21',NULL,'2026-11-21 08:39:35','2026-11-22 06:48:07',NULL,NULL,NULL,NULL,1);
INSERT INTO "expenses" ("id","group_id","paid_by_user_id","created_by_user_id","title","description","notes","category","split_method","subtotal_paise","tax_paise","tip_paise","discount_paise","total_paise","currency","expense_date","receipt_data_url","created_at","updated_at","archived_at","archived_by_user_id","archive_reason","financial_operation_id","version") VALUES(2,6,1,1,'Overall trip expenses','','','Travel','itemized',539000,0,0,0,539000,'INR','2026-12-09',NULL,'2026-12-09 11:50:04','2026-12-09 11:50:04',NULL,NULL,NULL,1,1);
INSERT INTO "expenses" ("id","group_id","paid_by_user_id","created_by_user_id","title","description","notes","category","split_method","subtotal_paise","tax_paise","tip_paise","discount_paise","total_paise","currency","expense_date","receipt_data_url","created_at","updated_at","archived_at","archived_by_user_id","archive_reason","financial_operation_id","version") VALUES(3,6,4,4,'Overall trip expenses','','','Other','itemized',30000,0,0,0,30000,'INR','2026-12-09',NULL,'2026-12-09 12:02:13','2026-12-09 12:02:13',NULL,NULL,NULL,2,1);
INSERT INTO "expenses" ("id","group_id","paid_by_user_id","created_by_user_id","title","description","notes","category","split_method","subtotal_paise","tax_paise","tip_paise","discount_paise","total_paise","currency","expense_date","receipt_data_url","created_at","updated_at","archived_at","archived_by_user_id","archive_reason","financial_operation_id","version") VALUES(4,8,1,1,'Restaurant Expenses','','','Food','itemized',86000,0,0,0,86000,'INR','2026-12-09',NULL,'2026-12-09 12:47:36','2026-12-09 12:47:36',NULL,NULL,NULL,5,1);
INSERT INTO "expenses" ("id","group_id","paid_by_user_id","created_by_user_id","title","description","notes","category","split_method","subtotal_paise","tax_paise","tip_paise","discount_paise","total_paise","currency","expense_date","receipt_data_url","created_at","updated_at","archived_at","archived_by_user_id","archive_reason","financial_operation_id","version") VALUES(5,8,4,4,'Restaurant expenses','','','Food','itemized',62000,0,0,0,62000,'INR','2026-12-09',NULL,'2026-12-09 12:49:39','2026-12-09 12:49:39',NULL,NULL,NULL,6,1);
CREATE TABLE expense_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      expense_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      unit_price_paise INTEGER NOT NULL CHECK (unit_price_paise > 0),
      quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
      total_paise INTEGER NOT NULL CHECK (total_paise > 0), category TEXT NOT NULL DEFAULT 'Other', client_key TEXT,
      FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE CASCADE
    );
INSERT INTO "expense_items" ("id","expense_id","name","unit_price_paise","quantity","total_paise","category","client_key") VALUES(3,1,'Bus tickets',150000,1,150000,'Other',NULL);
INSERT INTO "expense_items" ("id","expense_id","name","unit_price_paise","quantity","total_paise","category","client_key") VALUES(4,1,'Food',100000,1,100000,'Other',NULL);
INSERT INTO "expense_items" ("id","expense_id","name","unit_price_paise","quantity","total_paise","category","client_key") VALUES(5,2,'Travel',58000,1,58000,'Travel','1');
INSERT INTO "expense_items" ("id","expense_id","name","unit_price_paise","quantity","total_paise","category","client_key") VALUES(6,2,'Hotel stay',286000,1,286000,'Accommodation','84b88268-34d4-48c6-965b-47e457dcbef5');
INSERT INTO "expense_items" ("id","expense_id","name","unit_price_paise","quantity","total_paise","category","client_key") VALUES(7,2,'Food',150000,1,150000,'Food','52162415-993e-4674-8880-6678488c98b9');
INSERT INTO "expense_items" ("id","expense_id","name","unit_price_paise","quantity","total_paise","category","client_key") VALUES(8,2,'Snacks',45000,1,45000,'Other','93685b9f-4de6-4257-9d06-54c1bffc90d3');
INSERT INTO "expense_items" ("id","expense_id","name","unit_price_paise","quantity","total_paise","category","client_key") VALUES(9,3,'Visit to beaches',5000,2,10000,'Other','1');
INSERT INTO "expense_items" ("id","expense_id","name","unit_price_paise","quantity","total_paise","category","client_key") VALUES(10,3,'Visit to historical places',10000,2,20000,'Other','d0cd3b7b-c789-4918-be07-165c680fcee6');
INSERT INTO "expense_items" ("id","expense_id","name","unit_price_paise","quantity","total_paise","category","client_key") VALUES(11,4,'Pizza',40000,1,40000,'Food','1');
INSERT INTO "expense_items" ("id","expense_id","name","unit_price_paise","quantity","total_paise","category","client_key") VALUES(12,4,'Burger',15000,2,30000,'Food','1fe30126-0683-4183-a567-13a1a222bf11');
INSERT INTO "expense_items" ("id","expense_id","name","unit_price_paise","quantity","total_paise","category","client_key") VALUES(13,4,'Ice cream',8000,2,16000,'Other','7897207e-8738-4158-831d-6e16219f1039');
INSERT INTO "expense_items" ("id","expense_id","name","unit_price_paise","quantity","total_paise","category","client_key") VALUES(14,5,'Cold drink',15000,2,30000,'Food','1');
INSERT INTO "expense_items" ("id","expense_id","name","unit_price_paise","quantity","total_paise","category","client_key") VALUES(15,5,'French fries',12000,1,12000,'Other','a7217876-58a6-4a53-a1ba-d6ff2449ee79');
INSERT INTO "expense_items" ("id","expense_id","name","unit_price_paise","quantity","total_paise","category","client_key") VALUES(16,5,'Sandwich',10000,2,20000,'Food','634543a3-af38-49c0-873f-677bb438d606');
CREATE TABLE item_consumers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      share_weight INTEGER NOT NULL DEFAULT 1 CHECK (share_weight >= 1),
      UNIQUE (item_id, user_id),
      FOREIGN KEY (item_id) REFERENCES expense_items(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
INSERT INTO "item_consumers" ("id","item_id","user_id","share_weight") VALUES(3,3,1,1);
INSERT INTO "item_consumers" ("id","item_id","user_id","share_weight") VALUES(4,4,1,1);
INSERT INTO "item_consumers" ("id","item_id","user_id","share_weight") VALUES(5,5,1,1);
INSERT INTO "item_consumers" ("id","item_id","user_id","share_weight") VALUES(6,5,4,1);
INSERT INTO "item_consumers" ("id","item_id","user_id","share_weight") VALUES(7,6,1,1);
INSERT INTO "item_consumers" ("id","item_id","user_id","share_weight") VALUES(8,6,4,1);
INSERT INTO "item_consumers" ("id","item_id","user_id","share_weight") VALUES(9,7,1,1);
INSERT INTO "item_consumers" ("id","item_id","user_id","share_weight") VALUES(10,7,4,1);
INSERT INTO "item_consumers" ("id","item_id","user_id","share_weight") VALUES(11,8,4,1);
INSERT INTO "item_consumers" ("id","item_id","user_id","share_weight") VALUES(12,9,1,1);
INSERT INTO "item_consumers" ("id","item_id","user_id","share_weight") VALUES(13,9,4,1);
INSERT INTO "item_consumers" ("id","item_id","user_id","share_weight") VALUES(14,10,1,1);
INSERT INTO "item_consumers" ("id","item_id","user_id","share_weight") VALUES(15,10,4,1);
INSERT INTO "item_consumers" ("id","item_id","user_id","share_weight") VALUES(16,11,1,1);
INSERT INTO "item_consumers" ("id","item_id","user_id","share_weight") VALUES(17,11,4,1);
INSERT INTO "item_consumers" ("id","item_id","user_id","share_weight") VALUES(18,12,1,1);
INSERT INTO "item_consumers" ("id","item_id","user_id","share_weight") VALUES(19,12,4,1);
INSERT INTO "item_consumers" ("id","item_id","user_id","share_weight") VALUES(20,13,1,1);
INSERT INTO "item_consumers" ("id","item_id","user_id","share_weight") VALUES(21,13,4,1);
INSERT INTO "item_consumers" ("id","item_id","user_id","share_weight") VALUES(22,14,4,1);
INSERT INTO "item_consumers" ("id","item_id","user_id","share_weight") VALUES(23,15,1,1);
INSERT INTO "item_consumers" ("id","item_id","user_id","share_weight") VALUES(24,15,4,1);
INSERT INTO "item_consumers" ("id","item_id","user_id","share_weight") VALUES(25,16,4,1);
CREATE TABLE expense_splits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      expense_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      owed_paise INTEGER NOT NULL CHECK (owed_paise >= 0),
      item_subtotal_paise INTEGER NOT NULL DEFAULT 0,
      shared_charges_paise INTEGER NOT NULL DEFAULT 0,
      share_meta TEXT DEFAULT '',
      UNIQUE (expense_id, user_id),
      FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
INSERT INTO "expense_splits" ("id","expense_id","user_id","owed_paise","item_subtotal_paise","shared_charges_paise","share_meta") VALUES(2,1,1,283104,250000,33104,'items:250000,adj:33104');
INSERT INTO "expense_splits" ("id","expense_id","user_id","owed_paise","item_subtotal_paise","shared_charges_paise","share_meta") VALUES(3,2,1,247000,247000,0,'items:247000,adj:0');
INSERT INTO "expense_splits" ("id","expense_id","user_id","owed_paise","item_subtotal_paise","shared_charges_paise","share_meta") VALUES(4,2,4,292000,292000,0,'items:292000,adj:0');
INSERT INTO "expense_splits" ("id","expense_id","user_id","owed_paise","item_subtotal_paise","shared_charges_paise","share_meta") VALUES(5,3,1,15000,15000,0,'items:15000,adj:0');
INSERT INTO "expense_splits" ("id","expense_id","user_id","owed_paise","item_subtotal_paise","shared_charges_paise","share_meta") VALUES(6,3,4,15000,15000,0,'items:15000,adj:0');
INSERT INTO "expense_splits" ("id","expense_id","user_id","owed_paise","item_subtotal_paise","shared_charges_paise","share_meta") VALUES(7,4,1,43000,43000,0,'items:43000,adj:0');
INSERT INTO "expense_splits" ("id","expense_id","user_id","owed_paise","item_subtotal_paise","shared_charges_paise","share_meta") VALUES(8,4,4,43000,43000,0,'items:43000,adj:0');
INSERT INTO "expense_splits" ("id","expense_id","user_id","owed_paise","item_subtotal_paise","shared_charges_paise","share_meta") VALUES(9,5,4,56000,56000,0,'items:56000,adj:0');
INSERT INTO "expense_splits" ("id","expense_id","user_id","owed_paise","item_subtotal_paise","shared_charges_paise","share_meta") VALUES(10,5,1,6000,6000,0,'items:6000,adj:0');
CREATE TABLE settlements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL,
      payer_user_id INTEGER NOT NULL,
      receiver_user_id INTEGER NOT NULL,
      amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
      payment_method TEXT NOT NULL DEFAULT 'UPI',
      reference_code TEXT DEFAULT '',
      upi_uri TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'recorded', 'confirmed')),
      notes TEXT DEFAULT '',
      created_by INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      confirmed_at TEXT, idempotency_key TEXT,
      CHECK (payer_user_id <> receiver_user_id),
      FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE,
      FOREIGN KEY (payer_user_id) REFERENCES users(id) ON DELETE RESTRICT,
      FOREIGN KEY (receiver_user_id) REFERENCES users(id) ON DELETE RESTRICT,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT
    );
INSERT INTO "settlements" ("id","group_id","payer_user_id","receiver_user_id","amount_paise","payment_method","reference_code","upi_uri","status","notes","created_by","created_at","confirmed_at","idempotency_key") VALUES(1,6,4,1,11000,'UPI','','','confirmed','',4,'2026-12-09 12:04:11','2026-12-09 12:08:25','80428b09-2f82-4882-bc14-1c65eec8badf');
CREATE TABLE notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      group_id INTEGER,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      link_path TEXT DEFAULT '/dashboard',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE
    );
INSERT INTO "notifications" ("id","user_id","group_id","type","title","message","link_path","is_read","created_at") VALUES(1,1,NULL,'welcome','Welcome to SettleUp','Manage shared group bills and track your personal income, expenses, and budgets.','/groups',1,'2026-11-21 08:05:03');
INSERT INTO "notifications" ("id","user_id","group_id","type","title","message","link_path","is_read","created_at") VALUES(2,2,NULL,'welcome','Welcome to SettleUp','Manage shared group bills and track your personal income, expenses, and budgets.','/groups',0,'2026-11-22 06:38:58');
INSERT INTO "notifications" ("id","user_id","group_id","type","title","message","link_path","is_read","created_at") VALUES(3,3,NULL,'welcome','Welcome to SettleUp','Manage shared group bills and track your personal income, expenses, and budgets.','/groups',0,'2026-11-22 12:39:10');
INSERT INTO "notifications" ("id","user_id","group_id","type","title","message","link_path","is_read","created_at") VALUES(4,4,NULL,'welcome','Welcome to SettleUp','Manage shared group bills and track your personal income, expenses, and budgets.','/groups',0,'2026-11-24 01:56:00');
INSERT INTO "notifications" ("id","user_id","group_id","type","title","message","link_path","is_read","created_at") VALUES(5,5,NULL,'welcome','Welcome to SettleUp','Manage shared group bills and track your personal income, expenses, and budgets.','/groups',1,'2026-11-24 03:55:45');
INSERT INTO "notifications" ("id","user_id","group_id","type","title","message","link_path","is_read","created_at") VALUES(6,6,NULL,'welcome','Welcome to SettleUp','Manage shared group bills and track your personal income, expenses, and budgets.','/groups',0,'2026-11-25 11:37:54');
INSERT INTO "notifications" ("id","user_id","group_id","type","title","message","link_path","is_read","created_at") VALUES(7,6,2,'group_invite','Group invitation received','Arzoo Hanagi invited you to join "friends". Would you like to join?','/guest-group?invite=17402601caee2bed69e9cd28ea33a2925844563fb515f31bd1dc72497a447aef',0,'2026-11-26 02:49:53');
INSERT INTO "notifications" ("id","user_id","group_id","type","title","message","link_path","is_read","created_at") VALUES(8,4,6,'expense_added','New expense: Overall trip expenses','Arzoo Hanagi logged "Overall trip expenses". Your share is ₹2,920.00.','/expenses',0,'2026-12-09 11:50:04');
INSERT INTO "notifications" ("id","user_id","group_id","type","title","message","link_path","is_read","created_at") VALUES(9,1,6,'expense_added','New expense: Overall trip expenses','Reshma Hanagi logged "Overall trip expenses". Your share is ₹150.00.','/expenses',0,'2026-12-09 12:02:13');
INSERT INTO "notifications" ("id","user_id","group_id","type","title","message","link_path","is_read","created_at") VALUES(10,1,6,'settlement_recorded','Confirm received payment','Reshma Hanagi reported a ₹110.00 UPI payment. Please confirm once received.','/settlements',0,'2026-12-09 12:04:11');
INSERT INTO "notifications" ("id","user_id","group_id","type","title","message","link_path","is_read","created_at") VALUES(11,4,6,'settlement_confirmed','Payment confirmed','Arzoo Hanagi confirmed receipt of ₹110.00.','/settlements',0,'2026-12-09 12:08:25');
INSERT INTO "notifications" ("id","user_id","group_id","type","title","message","link_path","is_read","created_at") VALUES(12,1,7,'group_joined','New group member','Reshma Hanagi joined "Trip to Mysore".','/groups',0,'2026-12-09 12:24:03');
INSERT INTO "notifications" ("id","user_id","group_id","type","title","message","link_path","is_read","created_at") VALUES(13,1,8,'group_joined','New group member','Reshma Hanagi joined "Restaurant Bill".','/groups',0,'2026-12-09 12:43:30');
INSERT INTO "notifications" ("id","user_id","group_id","type","title","message","link_path","is_read","created_at") VALUES(14,4,8,'expense_added','New expense: Restaurant Expenses','Arzoo Hanagi logged "Restaurant Expenses". Your share is ₹430.00.','/expenses',0,'2026-12-09 12:47:36');
INSERT INTO "notifications" ("id","user_id","group_id","type","title","message","link_path","is_read","created_at") VALUES(15,1,8,'expense_added','New expense: Restaurant expenses','Reshma Hanagi logged "Restaurant expenses". Your share is ₹60.00.','/expenses',0,'2026-12-09 12:49:39');
INSERT INTO "notifications" ("id","user_id","group_id","type","title","message","link_path","is_read","created_at") VALUES(16,7,NULL,'welcome','Welcome to SettleUp','Manage shared group bills and track your personal income, expenses, and budgets.','/groups',0,'2026-12-10 01:00:17');
INSERT INTO "notifications" ("id","user_id","group_id","type","title","message","link_path","is_read","created_at") VALUES(17,1,11,'group_joined','New group member','Amaan Husain joined "Expense Entries".','/groups',0,'2026-12-10 01:11:59');
INSERT INTO "notifications" ("id","user_id","group_id","type","title","message","link_path","is_read","created_at") VALUES(18,8,NULL,'welcome','Welcome to SettleUp','Manage shared group bills and track your personal income, expenses, and budgets.','/groups',0,'2026-12-10 05:20:26');
CREATE TABLE activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER,
      user_id INTEGER NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id INTEGER,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(1,1,1,'group_created','group',1,'Arzoo Hanagi created group "Goa trip"','2026-11-21 08:36:35');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(2,1,1,'expense_created','expense',1,'Arzoo Hanagi added "Travel" (₹2,831.04)','2026-11-21 08:39:35');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(3,2,1,'group_created','group',2,'Arzoo Hanagi created group "friends"','2026-11-21 14:09:47');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(4,1,1,'expense_updated','expense',1,'Arzoo Hanagi updated "Trip to goa" (₹2,831.04)','2026-11-22 06:48:07');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(5,3,4,'group_created','group',3,'Reshma Hanagi created group "Test group"','2026-11-24 01:57:15');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(6,4,6,'group_created','group',4,'Dishant Talekar created group "Frnd circle"','2026-11-25 11:39:52');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(7,5,1,'group_created','group',5,'Arzoo Hanagi created group "Goa trip"','2026-12-09 10:40:47');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(8,6,1,'group_created','group',6,'Arzoo Hanagi created group "Goa trip"','2026-12-09 10:44:35');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(9,6,1,'expense_created','expense',2,'Arzoo Hanagi added "Overall trip expenses" (₹5,390.00)','2026-12-09 11:50:04');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(10,6,4,'expense_created','expense',3,'Reshma Hanagi added "Overall trip expenses" (₹300.00)','2026-12-09 12:02:13');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(11,6,4,'settlement_recorded','settlement',1,'Reshma Hanagi reported payment of ₹110.00 to Arzoo Hanagi','2026-12-09 12:04:11');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(12,6,1,'settlement_confirmed','settlement',1,'Arzoo Hanagi confirmed ₹110.00 settlement from Reshma Hanagi','2026-12-09 12:08:25');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(13,7,1,'group_created','group',7,'Arzoo Hanagi created group "Trip to Mysore"','2026-12-09 12:22:59');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(14,7,4,'member_joined','user',4,'Reshma Hanagi joined the group using an invitation','2026-12-09 12:24:03');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(15,8,1,'group_created','group',8,'Arzoo Hanagi created group "Restaurant Bill"','2026-12-09 12:42:02');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(16,8,4,'member_joined','user',4,'Reshma Hanagi joined the group using an invitation','2026-12-09 12:43:30');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(17,8,1,'expense_created','expense',4,'Arzoo Hanagi added "Restaurant Expenses" (₹860.00)','2026-12-09 12:47:36');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(18,8,4,'expense_created','expense',5,'Reshma Hanagi added "Restaurant expenses" (₹620.00)','2026-12-09 12:49:39');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(19,9,1,'group_created','group',9,'Arzoo Hanagi created group "Restaurant dinner"','2026-12-09 14:34:45');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(20,10,1,'group_created','group',10,'Arzoo Hanagi created group "Expense split"','2026-12-10 00:55:47');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(21,10,1,'expense_created','finance_expense',1,'Arzoo Hanagi added "item wise test" (100000 paise)','2026-12-10 01:05:46');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(22,11,1,'group_created','group',11,'Arzoo Hanagi created group "Expense Entries"','2026-12-10 01:11:22');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(23,11,7,'member_joined','user',7,'Amaan Husain joined the group using an invitation','2026-12-10 01:11:59');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(24,11,1,'expense_created','finance_expense',2,'Arzoo Hanagi added "Restuarant" (70000 paise)','2026-12-10 01:15:50');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(25,11,7,'expense_created','finance_expense',3,'Amaan Husain added "Snacks" (40000 paise)','2026-12-10 01:17:33');
INSERT INTO "activity_logs" ("id","group_id","user_id","action","entity_type","entity_id","summary","created_at") VALUES(26,12,8,'group_created','group',12,'Asfiya Khan created group "coorg"','2026-12-10 05:20:45');
CREATE TABLE personal_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'expense' CHECK (type IN ('income', 'expense')),
      color TEXT NOT NULL DEFAULT '#065F46',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (user_id, name, type),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
CREATE TABLE personal_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
      type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
      category TEXT NOT NULL,
      transaction_date TEXT NOT NULL,
      notes TEXT DEFAULT '',
      payment_method TEXT DEFAULT '',
      linked_group_expense_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (linked_group_expense_id) REFERENCES expenses(id) ON DELETE SET NULL
    );
INSERT INTO "personal_transactions" ("id","user_id","title","amount_paise","type","category","transaction_date","notes","payment_method","linked_group_expense_id","created_at","updated_at") VALUES(1,1,'Salary',1500000,'income','Salary & stipend','2026-11-21','','UPI',NULL,'2026-11-21 08:34:24','2026-11-21 08:34:24');
INSERT INTO "personal_transactions" ("id","user_id","title","amount_paise","type","category","transaction_date","notes","payment_method","linked_group_expense_id","created_at","updated_at") VALUES(2,1,'Rent',500000,'expense','Rent and accommodation','2026-11-21','','UPI',NULL,'2026-11-21 08:34:45','2026-11-21 08:34:45');
INSERT INTO "personal_transactions" ("id","user_id","title","amount_paise","type","category","transaction_date","notes","payment_method","linked_group_expense_id","created_at","updated_at") VALUES(3,1,'Gorceries',375000,'expense','Food and groceries','2026-11-21','','UPI',NULL,'2026-11-21 08:35:15','2026-11-21 08:35:15');
INSERT INTO "personal_transactions" ("id","user_id","title","amount_paise","type","category","transaction_date","notes","payment_method","linked_group_expense_id","created_at","updated_at") VALUES(4,1,'Skincare',100000,'expense','Personal care','2026-11-22','','UPI',NULL,'2026-11-22 06:43:30','2026-11-22 06:43:30');
INSERT INTO "personal_transactions" ("id","user_id","title","amount_paise","type","category","transaction_date","notes","payment_method","linked_group_expense_id","created_at","updated_at") VALUES(5,1,'Test salary',1500000,'income','Salary & stipend','2026-11-26','','UPI',NULL,'2026-11-26 02:45:00','2026-11-26 02:45:00');
INSERT INTO "personal_transactions" ("id","user_id","title","amount_paise","type","category","transaction_date","notes","payment_method","linked_group_expense_id","created_at","updated_at") VALUES(6,1,'Renovation',550000,'expense','Other expenses','2026-11-28','','UPI',NULL,'2026-11-28 06:26:24','2026-11-28 06:26:24');
CREATE TABLE personal_budgets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      scope TEXT NOT NULL CHECK (scope IN ('overall', 'category')),
      category TEXT NOT NULL DEFAULT '',
      period TEXT NOT NULL CHECK (period IN ('weekly', 'monthly')),
      limit_paise INTEGER NOT NULL CHECK (limit_paise > 0),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (user_id, scope, category, period),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
CREATE TABLE personal_savings_goals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      target_paise INTEGER NOT NULL CHECK (target_paise > 0),
      current_saved_paise INTEGER NOT NULL DEFAULT 0 CHECK (current_saved_paise >= 0),
      target_date TEXT,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
CREATE TABLE trip_ledgers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      group_id INTEGER,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      event_date TEXT NOT NULL DEFAULT (date('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE SET NULL
    );
INSERT INTO "trip_ledgers" ("id","user_id","group_id","title","description","event_date","created_at","updated_at") VALUES(1,1,NULL,'Cafe','','2026-11-21','2026-11-21 08:41:19','2026-11-28 06:28:42');
INSERT INTO "trip_ledgers" ("id","user_id","group_id","title","description","event_date","created_at","updated_at") VALUES(2,1,NULL,'Restaurant','','2026-11-22','2026-11-22 13:24:48','2026-12-10 05:59:08');
INSERT INTO "trip_ledgers" ("id","user_id","group_id","title","description","event_date","created_at","updated_at") VALUES(3,6,NULL,'Week','','2026-11-25','2026-11-25 11:52:31','2026-11-25 11:52:46');
INSERT INTO "trip_ledgers" ("id","user_id","group_id","title","description","event_date","created_at","updated_at") VALUES(4,4,NULL,'Stationary','','2026-12-09','2026-12-09 13:10:32','2026-12-09 13:12:07');
CREATE TABLE external_participants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      trip_ledger_id INTEGER,
      display_name TEXT NOT NULL,
      phone TEXT,
      email TEXT,
      linked_user_id INTEGER,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (trip_ledger_id) REFERENCES trip_ledgers(id) ON DELETE CASCADE,
      FOREIGN KEY (linked_user_id) REFERENCES users(id) ON DELETE SET NULL
    );
CREATE TABLE manual_balances (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      trip_ledger_id INTEGER,
      external_participant_id INTEGER,
      linked_user_id INTEGER,
      person_name TEXT NOT NULL,
      contact_ref TEXT DEFAULT '',
      participant_type TEXT NOT NULL DEFAULT 'external' CHECK (participant_type IN ('external', 'registered')),
      direction TEXT NOT NULL CHECK (direction IN ('to_pay', 'to_receive')),
      amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
      settled_paise INTEGER NOT NULL DEFAULT 0 CHECK (settled_paise >= 0),
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'partially_settled', 'settled')),
      trip_name TEXT DEFAULT '',
      description TEXT DEFAULT '',
      entry_date TEXT NOT NULL DEFAULT (date('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (trip_ledger_id) REFERENCES trip_ledgers(id) ON DELETE CASCADE,
      FOREIGN KEY (external_participant_id) REFERENCES external_participants(id) ON DELETE SET NULL,
      FOREIGN KEY (linked_user_id) REFERENCES users(id) ON DELETE SET NULL
    );
CREATE TABLE manual_balance_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      manual_balance_id INTEGER,
      trip_ledger_id INTEGER,
      action TEXT NOT NULL,
      amount_paise INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (manual_balance_id) REFERENCES manual_balances(id) ON DELETE SET NULL,
      FOREIGN KEY (trip_ledger_id) REFERENCES trip_ledgers(id) ON DELETE CASCADE
    );
CREATE TABLE trip_ledger_participants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ledger_id INTEGER NOT NULL,
      display_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (ledger_id) REFERENCES trip_ledgers(id) ON DELETE CASCADE
    );
INSERT INTO "trip_ledger_participants" ("id","ledger_id","display_name","created_at") VALUES(1,1,'Amaan','2026-11-21 08:41:19');
INSERT INTO "trip_ledger_participants" ("id","ledger_id","display_name","created_at") VALUES(2,1,'Arzoo','2026-11-21 08:41:19');
INSERT INTO "trip_ledger_participants" ("id","ledger_id","display_name","created_at") VALUES(3,1,'Aliya','2026-11-21 08:41:56');
INSERT INTO "trip_ledger_participants" ("id","ledger_id","display_name","created_at") VALUES(4,1,'Alfiya','2026-11-21 08:42:04');
INSERT INTO "trip_ledger_participants" ("id","ledger_id","display_name","created_at") VALUES(5,2,'Person A','2026-11-22 13:24:48');
INSERT INTO "trip_ledger_participants" ("id","ledger_id","display_name","created_at") VALUES(6,2,'Person B','2026-11-22 13:24:48');
INSERT INTO "trip_ledger_participants" ("id","ledger_id","display_name","created_at") VALUES(7,3,'Dishant','2026-11-25 11:52:31');
INSERT INTO "trip_ledger_participants" ("id","ledger_id","display_name","created_at") VALUES(8,3,'Arzoo','2026-11-25 11:52:31');
INSERT INTO "trip_ledger_participants" ("id","ledger_id","display_name","created_at") VALUES(9,4,'Person A','2026-12-09 13:10:32');
INSERT INTO "trip_ledger_participants" ("id","ledger_id","display_name","created_at") VALUES(10,4,'Person B','2026-12-09 13:10:32');
CREATE TABLE trip_ledger_expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ledger_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      expense_date TEXT NOT NULL,
      paid_by_participant_id INTEGER NOT NULL,
      total_paise INTEGER NOT NULL CHECK (total_paise > 0),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (ledger_id) REFERENCES trip_ledgers(id) ON DELETE CASCADE,
      FOREIGN KEY (paid_by_participant_id) REFERENCES trip_ledger_participants(id) ON DELETE RESTRICT
    );
INSERT INTO "trip_ledger_expenses" ("id","ledger_id","title","description","expense_date","paid_by_participant_id","total_paise","created_at","updated_at") VALUES(1,1,'Cafe','','2026-11-21',1,12000,'2026-11-21 08:43:02','2026-11-21 08:43:02');
INSERT INTO "trip_ledger_expenses" ("id","ledger_id","title","description","expense_date","paid_by_participant_id","total_paise","created_at","updated_at") VALUES(2,1,'Cafe','','2026-11-21',3,4000,'2026-11-21 08:43:43','2026-11-21 08:43:43');
INSERT INTO "trip_ledger_expenses" ("id","ledger_id","title","description","expense_date","paid_by_participant_id","total_paise","created_at","updated_at") VALUES(3,2,'Restaurant','','2026-11-22',5,130000,'2026-11-22 13:27:38','2026-11-22 13:27:38');
INSERT INTO "trip_ledger_expenses" ("id","ledger_id","title","description","expense_date","paid_by_participant_id","total_paise","created_at","updated_at") VALUES(4,4,'Stationary items','','2026-12-09',9,60000,'2026-12-09 13:12:07','2026-12-09 13:12:07');
CREATE TABLE trip_ledger_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      expense_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      unit_price_paise INTEGER NOT NULL CHECK (unit_price_paise > 0),
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      total_paise INTEGER NOT NULL CHECK (total_paise > 0), category TEXT NOT NULL DEFAULT 'Other', paid_by_participant_id INTEGER
  REFERENCES trip_ledger_participants(id) ON DELETE RESTRICT,
      FOREIGN KEY (expense_id) REFERENCES trip_ledger_expenses(id) ON DELETE CASCADE
    );
INSERT INTO "trip_ledger_items" ("id","expense_id","name","unit_price_paise","quantity","total_paise","category","paid_by_participant_id") VALUES(1,1,'coffee',6000,2,12000,'Other',NULL);
INSERT INTO "trip_ledger_items" ("id","expense_id","name","unit_price_paise","quantity","total_paise","category","paid_by_participant_id") VALUES(2,2,'Tea',2000,2,4000,'Other',NULL);
INSERT INTO "trip_ledger_items" ("id","expense_id","name","unit_price_paise","quantity","total_paise","category","paid_by_participant_id") VALUES(3,3,'Rice',50000,1,50000,'Other',NULL);
INSERT INTO "trip_ledger_items" ("id","expense_id","name","unit_price_paise","quantity","total_paise","category","paid_by_participant_id") VALUES(4,3,'Dal makhani',58000,1,58000,'Other',NULL);
INSERT INTO "trip_ledger_items" ("id","expense_id","name","unit_price_paise","quantity","total_paise","category","paid_by_participant_id") VALUES(5,3,'Chicken curry',20000,1,20000,'Other',NULL);
INSERT INTO "trip_ledger_items" ("id","expense_id","name","unit_price_paise","quantity","total_paise","category","paid_by_participant_id") VALUES(6,3,'Sweet',2000,1,2000,'Other',NULL);
INSERT INTO "trip_ledger_items" ("id","expense_id","name","unit_price_paise","quantity","total_paise","category","paid_by_participant_id") VALUES(7,4,'Books',7500,4,30000,'Other',9);
INSERT INTO "trip_ledger_items" ("id","expense_id","name","unit_price_paise","quantity","total_paise","category","paid_by_participant_id") VALUES(8,4,'Pen',500,10,5000,'Other',10);
INSERT INTO "trip_ledger_items" ("id","expense_id","name","unit_price_paise","quantity","total_paise","category","paid_by_participant_id") VALUES(9,4,'Pouch',25000,1,25000,'Other',9);
CREATE TABLE trip_ledger_item_consumers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id INTEGER NOT NULL,
      participant_id INTEGER NOT NULL,
      share_paise INTEGER NOT NULL CHECK (share_paise >= 0),
      FOREIGN KEY (item_id) REFERENCES trip_ledger_items(id) ON DELETE CASCADE,
      FOREIGN KEY (participant_id) REFERENCES trip_ledger_participants(id) ON DELETE RESTRICT,
      UNIQUE (item_id, participant_id)
    );
INSERT INTO "trip_ledger_item_consumers" ("id","item_id","participant_id","share_paise") VALUES(1,1,1,6000);
INSERT INTO "trip_ledger_item_consumers" ("id","item_id","participant_id","share_paise") VALUES(2,1,2,6000);
INSERT INTO "trip_ledger_item_consumers" ("id","item_id","participant_id","share_paise") VALUES(3,2,1,1000);
INSERT INTO "trip_ledger_item_consumers" ("id","item_id","participant_id","share_paise") VALUES(4,2,2,1000);
INSERT INTO "trip_ledger_item_consumers" ("id","item_id","participant_id","share_paise") VALUES(5,2,3,1000);
INSERT INTO "trip_ledger_item_consumers" ("id","item_id","participant_id","share_paise") VALUES(6,2,4,1000);
INSERT INTO "trip_ledger_item_consumers" ("id","item_id","participant_id","share_paise") VALUES(7,3,5,25000);
INSERT INTO "trip_ledger_item_consumers" ("id","item_id","participant_id","share_paise") VALUES(8,3,6,25000);
INSERT INTO "trip_ledger_item_consumers" ("id","item_id","participant_id","share_paise") VALUES(9,4,5,58000);
INSERT INTO "trip_ledger_item_consumers" ("id","item_id","participant_id","share_paise") VALUES(10,5,5,10000);
INSERT INTO "trip_ledger_item_consumers" ("id","item_id","participant_id","share_paise") VALUES(11,5,6,10000);
INSERT INTO "trip_ledger_item_consumers" ("id","item_id","participant_id","share_paise") VALUES(12,6,5,1000);
INSERT INTO "trip_ledger_item_consumers" ("id","item_id","participant_id","share_paise") VALUES(13,6,6,1000);
INSERT INTO "trip_ledger_item_consumers" ("id","item_id","participant_id","share_paise") VALUES(14,7,9,15000);
INSERT INTO "trip_ledger_item_consumers" ("id","item_id","participant_id","share_paise") VALUES(15,7,10,15000);
INSERT INTO "trip_ledger_item_consumers" ("id","item_id","participant_id","share_paise") VALUES(16,8,9,2500);
INSERT INTO "trip_ledger_item_consumers" ("id","item_id","participant_id","share_paise") VALUES(17,8,10,2500);
INSERT INTO "trip_ledger_item_consumers" ("id","item_id","participant_id","share_paise") VALUES(18,9,9,12500);
INSERT INTO "trip_ledger_item_consumers" ("id","item_id","participant_id","share_paise") VALUES(19,9,10,12500);
CREATE TABLE trip_ledger_shares (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      expense_id INTEGER NOT NULL,
      participant_id INTEGER NOT NULL,
      owed_paise INTEGER NOT NULL CHECK (owed_paise >= 0),
      FOREIGN KEY (expense_id) REFERENCES trip_ledger_expenses(id) ON DELETE CASCADE,
      FOREIGN KEY (participant_id) REFERENCES trip_ledger_participants(id) ON DELETE RESTRICT,
      UNIQUE (expense_id, participant_id)
    );
INSERT INTO "trip_ledger_shares" ("id","expense_id","participant_id","owed_paise") VALUES(1,1,1,6000);
INSERT INTO "trip_ledger_shares" ("id","expense_id","participant_id","owed_paise") VALUES(2,1,2,6000);
INSERT INTO "trip_ledger_shares" ("id","expense_id","participant_id","owed_paise") VALUES(3,2,1,1000);
INSERT INTO "trip_ledger_shares" ("id","expense_id","participant_id","owed_paise") VALUES(4,2,2,1000);
INSERT INTO "trip_ledger_shares" ("id","expense_id","participant_id","owed_paise") VALUES(5,2,3,1000);
INSERT INTO "trip_ledger_shares" ("id","expense_id","participant_id","owed_paise") VALUES(6,2,4,1000);
INSERT INTO "trip_ledger_shares" ("id","expense_id","participant_id","owed_paise") VALUES(7,3,5,94000);
INSERT INTO "trip_ledger_shares" ("id","expense_id","participant_id","owed_paise") VALUES(8,3,6,36000);
INSERT INTO "trip_ledger_shares" ("id","expense_id","participant_id","owed_paise") VALUES(9,4,9,30000);
INSERT INTO "trip_ledger_shares" ("id","expense_id","participant_id","owed_paise") VALUES(10,4,10,30000);
CREATE TABLE trip_ledger_settlements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ledger_id INTEGER NOT NULL,
      payer_participant_id INTEGER NOT NULL,
      receiver_participant_id INTEGER NOT NULL,
      amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
      settlement_date TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (ledger_id) REFERENCES trip_ledgers(id) ON DELETE CASCADE,
      FOREIGN KEY (payer_participant_id) REFERENCES trip_ledger_participants(id) ON DELETE RESTRICT,
      FOREIGN KEY (receiver_participant_id) REFERENCES trip_ledger_participants(id) ON DELETE RESTRICT
    );
INSERT INTO "trip_ledger_settlements" ("id","ledger_id","payer_participant_id","receiver_participant_id","amount_paise","settlement_date","note","created_at") VALUES(2,1,2,1,5000,'2026-11-28','Recorded from Quick Split suggested settlement','2026-11-28 06:28:35');
INSERT INTO "trip_ledger_settlements" ("id","ledger_id","payer_participant_id","receiver_participant_id","amount_paise","settlement_date","note","created_at") VALUES(3,1,2,3,2000,'2026-11-28','Recorded from Quick Split suggested settlement','2026-11-28 06:28:42');
INSERT INTO "trip_ledger_settlements" ("id","ledger_id","payer_participant_id","receiver_participant_id","amount_paise","settlement_date","note","created_at") VALUES(4,2,6,5,36000,'2026-12-10','Recorded from Quick Split suggested settlement','2026-12-10 05:59:08');
CREATE TABLE IF NOT EXISTS "d1_migrations" (   id INTEGER PRIMARY KEY AUTOINCREMENT,   name TEXT UNIQUE,   applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL );
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(1,'0001_initial_schema.sql','2026-11-23 18:32:40');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(2,'0002_guest_identity.sql','2026-11-23 18:46:09');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(3,'0003_email_invite_delivery.sql','2026-11-23 18:48:51');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(4,'0004_item_payers_and_categories.sql','2026-12-09 10:18:58');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(5,'0005_invitation_events.sql','2026-12-09 10:18:59');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(6,'0006_group_financial_participants.sql','2026-12-09 10:19:01');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(7,'0007_group_finance_backfill_runs.sql','2026-12-09 10:19:01');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(8,'0008_financial_write_control.sql','2026-12-09 10:19:03');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(9,'0009_group_finance_writer_leases.sql','2026-12-09 10:19:03');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(10,'0010_atomic_financial_operations.sql','2026-12-09 10:19:03');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(11,'0011_canonical_expense_versions.sql','2026-12-09 10:19:07');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(12,'0012_canonical_settlement_upi_snapshot.sql','2026-12-09 10:19:08');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(13,'0013_legacy_settlement_idempotency.sql','2026-12-09 10:19:09');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(14,'0014_legacy_expense_revisions.sql','2026-12-09 10:19:10');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(15,'0015_backfill_fencing_and_recovery_audit.sql','2026-12-09 10:19:12');
INSERT INTO "d1_migrations" ("id","name","applied_at") VALUES(16,'0016_immutable_legacy_expense_revisions.sql','2026-12-09 10:19:15');
CREATE TABLE guest_members (   id INTEGER PRIMARY KEY AUTOINCREMENT,   group_id INTEGER NOT NULL,   source_session_id INTEGER NOT NULL UNIQUE,   display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 80),   linked_user_id INTEGER,   joined_at TEXT NOT NULL DEFAULT (datetime('now')),   FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE,   FOREIGN KEY (source_session_id) REFERENCES guest_sessions(id) ON DELETE CASCADE,   FOREIGN KEY (linked_user_id) REFERENCES users(id) ON DELETE SET NULL );
INSERT INTO "guest_members" ("id","group_id","source_session_id","display_name","linked_user_id","joined_at") VALUES(1,1,2,'Amaan Husain',NULL,'2026-11-24 01:14:40');
INSERT INTO "guest_members" ("id","group_id","source_session_id","display_name","linked_user_id","joined_at") VALUES(2,1,3,'Asfiya Khan',NULL,'2026-11-24 03:32:03');
INSERT INTO "guest_members" ("id","group_id","source_session_id","display_name","linked_user_id","joined_at") VALUES(3,1,4,'Virus.exe',5,'2026-11-24 03:54:29');
INSERT INTO "guest_members" ("id","group_id","source_session_id","display_name","linked_user_id","joined_at") VALUES(4,6,8,'Reshma Hanagi',4,'2026-12-09 10:48:19');
INSERT INTO "guest_members" ("id","group_id","source_session_id","display_name","linked_user_id","joined_at") VALUES(5,9,13,'Amaan Hussain',NULL,'2026-12-09 15:27:32');
INSERT INTO "guest_members" ("id","group_id","source_session_id","display_name","linked_user_id","joined_at") VALUES(6,10,14,'Amaan Husain',7,'2026-12-10 00:57:48');
CREATE TABLE email_invite_batches (   request_id TEXT PRIMARY KEY,   group_id INTEGER NOT NULL,   requested_by_user_id INTEGER NOT NULL,   status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'partial', 'failed')),   response_json TEXT,   created_at TEXT NOT NULL DEFAULT (datetime('now')),   updated_at TEXT NOT NULL DEFAULT (datetime('now')),   FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE,   FOREIGN KEY (requested_by_user_id) REFERENCES users(id) ON DELETE CASCADE );
INSERT INTO "email_invite_batches" ("request_id","group_id","requested_by_user_id","status","response_json","created_at","updated_at") VALUES('f55ed74beff2475e8d0c01e37fb17dd3',1,1,'sent','{"ok":true,"sentCount":1,"failedIndexes":[],"results":[{"index":0,"ok":true}],"requestId":"f55ed74beff2475e8d0c01e37fb17dd3"}','2026-11-24 01:06:17','2026-11-24 01:06:20');
INSERT INTO "email_invite_batches" ("request_id","group_id","requested_by_user_id","status","response_json","created_at","updated_at") VALUES('20559e393e45465ebd48ba3966ad99f4',3,4,'sent','{"ok":true,"sentCount":1,"failedIndexes":[],"results":[{"index":0,"ok":true}],"requestId":"20559e393e45465ebd48ba3966ad99f4"}','2026-11-24 01:59:12','2026-11-24 01:59:16');
INSERT INTO "email_invite_batches" ("request_id","group_id","requested_by_user_id","status","response_json","created_at","updated_at") VALUES('04480a17ccde449b92d2755a4f67b4f5',2,1,'sent','{"ok":true,"sentCount":1,"failedIndexes":[],"results":[{"index":0,"ok":true}],"requestId":"04480a17ccde449b92d2755a4f67b4f5"}','2026-11-28 07:08:20','2026-11-28 07:08:24');
INSERT INTO "email_invite_batches" ("request_id","group_id","requested_by_user_id","status","response_json","created_at","updated_at") VALUES('ba40da4585a1412f87f48fd09f24939e',2,1,'sent','{"ok":true,"sentCount":1,"failedIndexes":[],"results":[{"index":0,"ok":true}],"requestId":"ba40da4585a1412f87f48fd09f24939e"}','2026-11-28 07:10:55','2026-11-28 07:10:59');
CREATE TABLE email_invite_usage (   id INTEGER PRIMARY KEY AUTOINCREMENT,   request_id TEXT NOT NULL UNIQUE,   user_id INTEGER NOT NULL,   recipient_count INTEGER NOT NULL CHECK (recipient_count > 0),   created_at TEXT NOT NULL DEFAULT (datetime('now')),   FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE );
INSERT INTO "email_invite_usage" ("id","request_id","user_id","recipient_count","created_at") VALUES(1,'f55ed74beff2475e8d0c01e37fb17dd3',1,1,'2026-11-24 01:06:17');
INSERT INTO "email_invite_usage" ("id","request_id","user_id","recipient_count","created_at") VALUES(2,'20559e393e45465ebd48ba3966ad99f4',4,1,'2026-11-24 01:59:12');
INSERT INTO "email_invite_usage" ("id","request_id","user_id","recipient_count","created_at") VALUES(3,'04480a17ccde449b92d2755a4f67b4f5',1,1,'2026-11-28 07:08:20');
INSERT INTO "email_invite_usage" ("id","request_id","user_id","recipient_count","created_at") VALUES(4,'ba40da4585a1412f87f48fd09f24939e',1,1,'2026-11-28 07:10:55');
CREATE TABLE expense_item_payers (
  item_id INTEGER PRIMARY KEY,
  paid_by_user_id INTEGER NOT NULL,
  FOREIGN KEY (item_id) REFERENCES expense_items(id) ON DELETE CASCADE,
  FOREIGN KEY (paid_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
);
INSERT INTO "expense_item_payers" ("item_id","paid_by_user_id") VALUES(5,1);
INSERT INTO "expense_item_payers" ("item_id","paid_by_user_id") VALUES(6,4);
INSERT INTO "expense_item_payers" ("item_id","paid_by_user_id") VALUES(7,1);
INSERT INTO "expense_item_payers" ("item_id","paid_by_user_id") VALUES(8,1);
INSERT INTO "expense_item_payers" ("item_id","paid_by_user_id") VALUES(9,4);
INSERT INTO "expense_item_payers" ("item_id","paid_by_user_id") VALUES(10,1);
INSERT INTO "expense_item_payers" ("item_id","paid_by_user_id") VALUES(11,1);
INSERT INTO "expense_item_payers" ("item_id","paid_by_user_id") VALUES(12,1);
INSERT INTO "expense_item_payers" ("item_id","paid_by_user_id") VALUES(13,1);
INSERT INTO "expense_item_payers" ("item_id","paid_by_user_id") VALUES(14,4);
INSERT INTO "expense_item_payers" ("item_id","paid_by_user_id") VALUES(15,4);
INSERT INTO "expense_item_payers" ("item_id","paid_by_user_id") VALUES(16,4);
CREATE TABLE invitation_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invitation_id INTEGER NOT NULL,
  group_id INTEGER NOT NULL,
  actor_user_id INTEGER,
  guest_member_id INTEGER,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'link_generated', 'whatsapp_share_initiated', 'accepted', 'member_joined'
  )),
  event_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (invitation_id) REFERENCES invitations(id) ON DELETE CASCADE,
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE,
  FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (guest_member_id) REFERENCES guest_members(id) ON DELETE SET NULL,
  CHECK (actor_user_id IS NOT NULL OR guest_member_id IS NOT NULL)
);
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(1,16,1,1,NULL,'link_generated','link_generated:16:1:once','2026-12-09 10:31:42');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(2,16,1,1,NULL,'whatsapp_share_initiated','whatsapp_share_initiated:16:1:a814a1a2-3dc1-4170-86fb-d2ec3ae5f771','2026-12-09 10:31:42');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(3,17,5,1,NULL,'link_generated','link_generated:17:1:once','2026-12-09 10:41:01');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(4,18,6,1,NULL,'link_generated','link_generated:18:1:once','2026-12-09 10:44:51');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(5,19,6,1,NULL,'link_generated','link_generated:19:1:once','2026-12-09 10:45:18');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(6,19,6,1,NULL,'whatsapp_share_initiated','whatsapp_share_initiated:19:1:66661b42-9945-4436-8e5f-011f54ea8cfd','2026-12-09 10:45:20');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(7,19,6,NULL,4,'accepted','accepted-guest:19:4','2026-12-09 10:48:20');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(8,19,6,NULL,4,'member_joined','joined-guest:19:4','2026-12-09 10:48:20');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(9,20,7,1,NULL,'link_generated','link_generated:20:1:once','2026-12-09 12:23:17');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(10,21,7,1,NULL,'link_generated','link_generated:21:1:once','2026-12-09 12:23:23');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(11,21,7,1,NULL,'whatsapp_share_initiated','whatsapp_share_initiated:21:1:f498c1a2-8203-44fa-aff9-983c3f30dac4','2026-12-09 12:23:24');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(12,21,7,4,NULL,'accepted','accepted:21:4','2026-12-09 12:24:03');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(13,21,7,4,NULL,'member_joined','joined:21:4','2026-12-09 12:24:03');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(14,22,8,1,NULL,'link_generated','link_generated:22:1:once','2026-12-09 12:42:09');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(15,23,8,1,NULL,'link_generated','link_generated:23:1:once','2026-12-09 12:42:17');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(16,23,8,1,NULL,'whatsapp_share_initiated','whatsapp_share_initiated:23:1:fd43a004-8966-4c7e-aab8-41a0ad841f06','2026-12-09 12:42:17');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(17,23,8,4,NULL,'accepted','accepted:23:4','2026-12-09 12:43:30');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(18,23,8,4,NULL,'member_joined','joined:23:4','2026-12-09 12:43:30');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(19,26,9,1,NULL,'link_generated','link_generated:26:1:once','2026-12-09 15:26:22');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(20,26,9,1,NULL,'whatsapp_share_initiated','whatsapp_share_initiated:26:1:83b8ce96-0664-408c-a6ac-3f7cd5c3b948','2026-12-09 15:26:24');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(21,26,9,NULL,5,'accepted','accepted-guest:26:5','2026-12-09 15:27:32');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(22,26,9,NULL,5,'member_joined','joined-guest:26:5','2026-12-09 15:27:32');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(23,27,10,1,NULL,'link_generated','link_generated:27:1:once','2026-12-10 00:56:01');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(24,28,10,1,NULL,'link_generated','link_generated:28:1:once','2026-12-10 00:56:15');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(25,28,10,1,NULL,'whatsapp_share_initiated','whatsapp_share_initiated:28:1:e4ccb1a1-65d4-4395-9282-3be2ee842fcf','2026-12-10 00:56:16');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(26,28,10,NULL,6,'accepted','accepted-guest:28:6','2026-12-10 00:57:48');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(27,28,10,NULL,6,'member_joined','joined-guest:28:6','2026-12-10 00:57:48');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(28,29,11,1,NULL,'link_generated','link_generated:29:1:once','2026-12-10 01:11:38');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(29,29,11,7,NULL,'accepted','accepted:29:7','2026-12-10 01:11:59');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(30,29,11,7,NULL,'member_joined','joined:29:7','2026-12-10 01:11:59');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(31,30,12,8,NULL,'link_generated','link_generated:30:8:once','2026-12-10 05:32:16');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(32,31,12,8,NULL,'link_generated','link_generated:31:8:once','2026-12-10 05:32:23');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(33,31,12,8,NULL,'whatsapp_share_initiated','whatsapp_share_initiated:31:8:8a516455-19e8-46f2-abed-4216ec6ca73c','2026-12-10 05:32:23');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(34,32,11,1,NULL,'link_generated','link_generated:32:1:once','2026-12-10 05:34:48');
INSERT INTO "invitation_events" ("id","invitation_id","group_id","actor_user_id","guest_member_id","event_type","event_key","created_at") VALUES(35,32,11,1,NULL,'whatsapp_share_initiated','whatsapp_share_initiated:32:1:6d14fb4a-69d3-4aad-80ad-c1abf0e68ec8','2026-12-10 05:34:48');
CREATE TABLE group_financial_participants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  user_id INTEGER,
  guest_member_id INTEGER,
  display_name_snapshot TEXT NOT NULL,
  canonical_participant_id INTEGER,
  identity_retired_at TEXT,
  identity_retirement_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (group_id, id),
  CHECK (user_id IS NOT NULL OR guest_member_id IS NOT NULL OR identity_retired_at IS NOT NULL),
  CHECK (canonical_participant_id IS NULL OR canonical_participant_id <> id),
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (guest_member_id) REFERENCES guest_members(id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id, canonical_participant_id)
    REFERENCES group_financial_participants(group_id, id) ON DELETE RESTRICT
);
INSERT INTO "group_financial_participants" ("id","group_id","user_id","guest_member_id","display_name_snapshot","canonical_participant_id","identity_retired_at","identity_retirement_reason","created_at","updated_at") VALUES(1,6,4,NULL,'Reshma Hanagi',NULL,NULL,NULL,'2026-12-09 10:51:19','2026-12-09 10:51:19');
INSERT INTO "group_financial_participants" ("id","group_id","user_id","guest_member_id","display_name_snapshot","canonical_participant_id","identity_retired_at","identity_retirement_reason","created_at","updated_at") VALUES(2,6,NULL,4,'Reshma Hanagi',1,NULL,NULL,'2026-12-09 10:51:19','2026-12-09 10:51:19');
INSERT INTO "group_financial_participants" ("id","group_id","user_id","guest_member_id","display_name_snapshot","canonical_participant_id","identity_retired_at","identity_retirement_reason","created_at","updated_at") VALUES(3,10,7,NULL,'Amaan Husain',NULL,NULL,NULL,'2026-12-10 01:00:17','2026-12-10 01:00:17');
INSERT INTO "group_financial_participants" ("id","group_id","user_id","guest_member_id","display_name_snapshot","canonical_participant_id","identity_retired_at","identity_retirement_reason","created_at","updated_at") VALUES(4,10,NULL,6,'Amaan Husain',3,NULL,NULL,'2026-12-10 01:00:17','2026-12-10 01:00:17');
INSERT INTO "group_financial_participants" ("id","group_id","user_id","guest_member_id","display_name_snapshot","canonical_participant_id","identity_retired_at","identity_retirement_reason","created_at","updated_at") VALUES(5,10,1,NULL,'Arzoo Hanagi',NULL,NULL,NULL,'2026-12-10 01:05:46','2026-12-10 01:05:46');
INSERT INTO "group_financial_participants" ("id","group_id","user_id","guest_member_id","display_name_snapshot","canonical_participant_id","identity_retired_at","identity_retirement_reason","created_at","updated_at") VALUES(7,11,1,NULL,'Arzoo Hanagi',NULL,NULL,NULL,'2026-12-10 01:15:50','2026-12-10 01:15:50');
INSERT INTO "group_financial_participants" ("id","group_id","user_id","guest_member_id","display_name_snapshot","canonical_participant_id","identity_retired_at","identity_retirement_reason","created_at","updated_at") VALUES(8,11,7,NULL,'Amaan Husain',NULL,NULL,NULL,'2026-12-10 01:15:50','2026-12-10 01:15:50');
CREATE TABLE group_financial_expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  paid_by_participant_id INTEGER NOT NULL,
  created_by_user_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Other',
  split_method TEXT NOT NULL CHECK (split_method IN ('equal','exact','percentage','shares','itemized')),
  subtotal_paise INTEGER NOT NULL CHECK (subtotal_paise >= 0),
  tax_paise INTEGER NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
  tip_paise INTEGER NOT NULL DEFAULT 0 CHECK (tip_paise >= 0),
  discount_paise INTEGER NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  total_paise INTEGER NOT NULL CHECK (total_paise > 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  expense_date TEXT NOT NULL,
  receipt_data_url TEXT,
  source_legacy_expense_id INTEGER UNIQUE,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL DEFAULT '',
  archived_at TEXT,
  archived_by_user_id INTEGER,
  archive_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')), version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  UNIQUE (group_id, id),
  UNIQUE (group_id, created_by_user_id, idempotency_key),
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id, paid_by_participant_id) REFERENCES group_financial_participants(group_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (archived_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (source_legacy_expense_id) REFERENCES expenses(id) ON DELETE RESTRICT
);
INSERT INTO "group_financial_expenses" ("id","group_id","paid_by_participant_id","created_by_user_id","title","description","notes","category","split_method","subtotal_paise","tax_paise","tip_paise","discount_paise","total_paise","currency","expense_date","receipt_data_url","source_legacy_expense_id","idempotency_key","request_hash","archived_at","archived_by_user_id","archive_reason","created_at","updated_at","version") VALUES(1,10,5,1,'item wise test','','','Food','itemized',100000,0,0,0,100000,'INR','2026-12-10',NULL,NULL,'ba6f28de-7e37-4aa9-9293-ff4254ea8ace','5059e07561b22e626c2ef057745477c018563256d48e55f92d833b7718754e64',NULL,NULL,NULL,'2026-12-10 01:05:46','2026-12-10 01:05:46',1);
INSERT INTO "group_financial_expenses" ("id","group_id","paid_by_participant_id","created_by_user_id","title","description","notes","category","split_method","subtotal_paise","tax_paise","tip_paise","discount_paise","total_paise","currency","expense_date","receipt_data_url","source_legacy_expense_id","idempotency_key","request_hash","archived_at","archived_by_user_id","archive_reason","created_at","updated_at","version") VALUES(2,11,7,1,'Restuarant','','','Food','itemized',70000,0,0,0,70000,'INR','2026-12-10',NULL,NULL,'9ec73dc2-b933-4369-8db7-49ecd7270638','8918d1b5c3e96636c912ce39287e8253e3f564f395901f46a9f0416eca243cb9',NULL,NULL,NULL,'2026-12-10 01:15:50','2026-12-10 01:15:50',1);
INSERT INTO "group_financial_expenses" ("id","group_id","paid_by_participant_id","created_by_user_id","title","description","notes","category","split_method","subtotal_paise","tax_paise","tip_paise","discount_paise","total_paise","currency","expense_date","receipt_data_url","source_legacy_expense_id","idempotency_key","request_hash","archived_at","archived_by_user_id","archive_reason","created_at","updated_at","version") VALUES(3,11,8,7,'Snacks','','','Food','itemized',40000,0,0,0,40000,'INR','2026-12-10',NULL,NULL,'42680692-955a-431f-9130-6e966d9732f2','343d120f172a57ea0d73c1c165cb77e76f5e1ed4f92c91c29751f08bf0a5a695',NULL,NULL,NULL,'2026-12-10 01:17:33','2026-12-10 01:17:33',1);
CREATE TABLE group_financial_expense_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  expense_id INTEGER NOT NULL,
  source_legacy_item_id INTEGER UNIQUE,
  client_key TEXT,
  name TEXT NOT NULL,
  unit_price_paise INTEGER NOT NULL CHECK (unit_price_paise > 0),
  quantity INTEGER NOT NULL CHECK (quantity >= 1),
  total_paise INTEGER NOT NULL CHECK (total_paise > 0),
  category TEXT NOT NULL DEFAULT 'Other',
  UNIQUE (group_id, id),
  FOREIGN KEY (group_id, expense_id) REFERENCES group_financial_expenses(group_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (source_legacy_item_id) REFERENCES expense_items(id) ON DELETE RESTRICT
);
INSERT INTO "group_financial_expense_items" ("id","group_id","expense_id","source_legacy_item_id","client_key","name","unit_price_paise","quantity","total_paise","category") VALUES(1,10,1,NULL,'1','Briyani',30000,2,60000,'Food');
INSERT INTO "group_financial_expense_items" ("id","group_id","expense_id","source_legacy_item_id","client_key","name","unit_price_paise","quantity","total_paise","category") VALUES(2,10,1,NULL,'28c3ec5f-2a03-4167-88b6-1807e9c23cce','juice',10000,1,10000,'Food');
INSERT INTO "group_financial_expense_items" ("id","group_id","expense_id","source_legacy_item_id","client_key","name","unit_price_paise","quantity","total_paise","category") VALUES(3,10,1,NULL,'aace1271-5ff0-4ae2-adfd-f079fbeeece4','dessert',15000,2,30000,'Food');
INSERT INTO "group_financial_expense_items" ("id","group_id","expense_id","source_legacy_item_id","client_key","name","unit_price_paise","quantity","total_paise","category") VALUES(4,11,2,NULL,'1','Chicken Briyani',25000,2,50000,'Food');
INSERT INTO "group_financial_expense_items" ("id","group_id","expense_id","source_legacy_item_id","client_key","name","unit_price_paise","quantity","total_paise","category") VALUES(5,11,2,NULL,'4a5cb9dc-f288-455d-8994-c2bc68d0441d','Soft Drink',10000,2,20000,'Food');
INSERT INTO "group_financial_expense_items" ("id","group_id","expense_id","source_legacy_item_id","client_key","name","unit_price_paise","quantity","total_paise","category") VALUES(6,11,3,NULL,'1','Sandwich',12000,2,24000,'Food');
INSERT INTO "group_financial_expense_items" ("id","group_id","expense_id","source_legacy_item_id","client_key","name","unit_price_paise","quantity","total_paise","category") VALUES(7,11,3,NULL,'1e643b25-2d50-4bac-abe0-7f2629349381','French fries',16000,1,16000,'Food');
CREATE TABLE group_financial_expense_shares (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  expense_id INTEGER NOT NULL,
  participant_id INTEGER NOT NULL,
  owed_paise INTEGER NOT NULL CHECK (owed_paise >= 0),
  item_subtotal_paise INTEGER NOT NULL DEFAULT 0,
  shared_charges_paise INTEGER NOT NULL DEFAULT 0,
  share_meta TEXT NOT NULL DEFAULT '',
  source_legacy_split_id INTEGER UNIQUE,
  FOREIGN KEY (group_id, expense_id) REFERENCES group_financial_expenses(group_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id, participant_id) REFERENCES group_financial_participants(group_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (source_legacy_split_id) REFERENCES expense_splits(id) ON DELETE RESTRICT,
  UNIQUE (expense_id, participant_id)
);
INSERT INTO "group_financial_expense_shares" ("id","group_id","expense_id","participant_id","owed_paise","item_subtotal_paise","shared_charges_paise","share_meta","source_legacy_split_id") VALUES(1,10,1,3,60000,60000,0,'items:60000,adj:0',NULL);
INSERT INTO "group_financial_expense_shares" ("id","group_id","expense_id","participant_id","owed_paise","item_subtotal_paise","shared_charges_paise","share_meta","source_legacy_split_id") VALUES(2,10,1,5,40000,40000,0,'items:40000,adj:0',NULL);
INSERT INTO "group_financial_expense_shares" ("id","group_id","expense_id","participant_id","owed_paise","item_subtotal_paise","shared_charges_paise","share_meta","source_legacy_split_id") VALUES(3,11,2,7,35000,35000,0,'items:35000,adj:0',NULL);
INSERT INTO "group_financial_expense_shares" ("id","group_id","expense_id","participant_id","owed_paise","item_subtotal_paise","shared_charges_paise","share_meta","source_legacy_split_id") VALUES(4,11,2,8,35000,35000,0,'items:35000,adj:0',NULL);
INSERT INTO "group_financial_expense_shares" ("id","group_id","expense_id","participant_id","owed_paise","item_subtotal_paise","shared_charges_paise","share_meta","source_legacy_split_id") VALUES(5,11,3,7,24000,24000,0,'items:24000,adj:0',NULL);
INSERT INTO "group_financial_expense_shares" ("id","group_id","expense_id","participant_id","owed_paise","item_subtotal_paise","shared_charges_paise","share_meta","source_legacy_split_id") VALUES(6,11,3,8,16000,16000,0,'items:16000,adj:0',NULL);
CREATE TABLE group_financial_item_consumers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  item_id INTEGER NOT NULL,
  participant_id INTEGER NOT NULL,
  share_weight INTEGER NOT NULL DEFAULT 1 CHECK (share_weight > 0),
  allocated_paise INTEGER CHECK (allocated_paise IS NULL OR allocated_paise >= 0),
  allocation_status TEXT NOT NULL DEFAULT 'recorded' CHECK (allocation_status IN ('recorded','legacy_not_recorded')),
  source_legacy_consumer_id INTEGER UNIQUE,
  FOREIGN KEY (group_id, item_id) REFERENCES group_financial_expense_items(group_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id, participant_id) REFERENCES group_financial_participants(group_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (source_legacy_consumer_id) REFERENCES item_consumers(id) ON DELETE RESTRICT,
  UNIQUE (item_id, participant_id),
  CHECK ((allocation_status = 'recorded' AND allocated_paise IS NOT NULL) OR
         (allocation_status = 'legacy_not_recorded' AND allocated_paise IS NULL))
);
INSERT INTO "group_financial_item_consumers" ("id","group_id","item_id","participant_id","share_weight","allocated_paise","allocation_status","source_legacy_consumer_id") VALUES(1,10,1,3,1,30000,'recorded',NULL);
INSERT INTO "group_financial_item_consumers" ("id","group_id","item_id","participant_id","share_weight","allocated_paise","allocation_status","source_legacy_consumer_id") VALUES(2,10,3,3,1,30000,'recorded',NULL);
INSERT INTO "group_financial_item_consumers" ("id","group_id","item_id","participant_id","share_weight","allocated_paise","allocation_status","source_legacy_consumer_id") VALUES(3,10,1,5,1,30000,'recorded',NULL);
INSERT INTO "group_financial_item_consumers" ("id","group_id","item_id","participant_id","share_weight","allocated_paise","allocation_status","source_legacy_consumer_id") VALUES(4,10,2,5,1,10000,'recorded',NULL);
INSERT INTO "group_financial_item_consumers" ("id","group_id","item_id","participant_id","share_weight","allocated_paise","allocation_status","source_legacy_consumer_id") VALUES(5,11,4,7,1,25000,'recorded',NULL);
INSERT INTO "group_financial_item_consumers" ("id","group_id","item_id","participant_id","share_weight","allocated_paise","allocation_status","source_legacy_consumer_id") VALUES(6,11,5,7,1,10000,'recorded',NULL);
INSERT INTO "group_financial_item_consumers" ("id","group_id","item_id","participant_id","share_weight","allocated_paise","allocation_status","source_legacy_consumer_id") VALUES(7,11,4,8,1,25000,'recorded',NULL);
INSERT INTO "group_financial_item_consumers" ("id","group_id","item_id","participant_id","share_weight","allocated_paise","allocation_status","source_legacy_consumer_id") VALUES(8,11,5,8,1,10000,'recorded',NULL);
INSERT INTO "group_financial_item_consumers" ("id","group_id","item_id","participant_id","share_weight","allocated_paise","allocation_status","source_legacy_consumer_id") VALUES(9,11,6,7,1,24000,'recorded',NULL);
INSERT INTO "group_financial_item_consumers" ("id","group_id","item_id","participant_id","share_weight","allocated_paise","allocation_status","source_legacy_consumer_id") VALUES(10,11,7,8,1,16000,'recorded',NULL);
CREATE TABLE group_financial_item_payers (
  group_id INTEGER NOT NULL,
  item_id INTEGER PRIMARY KEY,
  payer_participant_id INTEGER NOT NULL,
  source_legacy_item_id INTEGER UNIQUE,
  FOREIGN KEY (group_id, item_id) REFERENCES group_financial_expense_items(group_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id, payer_participant_id) REFERENCES group_financial_participants(group_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (source_legacy_item_id) REFERENCES expense_item_payers(item_id) ON DELETE RESTRICT
);
INSERT INTO "group_financial_item_payers" ("group_id","item_id","payer_participant_id","source_legacy_item_id") VALUES(10,1,5,NULL);
INSERT INTO "group_financial_item_payers" ("group_id","item_id","payer_participant_id","source_legacy_item_id") VALUES(10,2,5,NULL);
INSERT INTO "group_financial_item_payers" ("group_id","item_id","payer_participant_id","source_legacy_item_id") VALUES(10,3,5,NULL);
INSERT INTO "group_financial_item_payers" ("group_id","item_id","payer_participant_id","source_legacy_item_id") VALUES(11,4,7,NULL);
INSERT INTO "group_financial_item_payers" ("group_id","item_id","payer_participant_id","source_legacy_item_id") VALUES(11,5,7,NULL);
INSERT INTO "group_financial_item_payers" ("group_id","item_id","payer_participant_id","source_legacy_item_id") VALUES(11,6,8,NULL);
INSERT INTO "group_financial_item_payers" ("group_id","item_id","payer_participant_id","source_legacy_item_id") VALUES(11,7,8,NULL);
CREATE TABLE group_financial_settlements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  payer_participant_id INTEGER NOT NULL,
  receiver_participant_id INTEGER NOT NULL,
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  payment_method TEXT NOT NULL,
  payment_channel TEXT NOT NULL CHECK (payment_channel IN ('outside_manual','provider_verified')),
  reference_code TEXT NOT NULL DEFAULT '',
  provider_name TEXT,
  provider_transaction_id TEXT UNIQUE,
  evidence_reference TEXT,
  status TEXT NOT NULL DEFAULT 'recorded' CHECK (status IN ('pending','recorded','confirmed')),
  created_by_user_id INTEGER,
  created_by_guest_member_id INTEGER,
  source_legacy_settlement_id INTEGER UNIQUE,
  idempotency_key TEXT NOT NULL,
  confirmed_by_user_id INTEGER,
  confirmed_at TEXT,
  confirmation_method TEXT,
  confirmation_evidence_reference TEXT,
  confirmation_evidence_data_url TEXT,
  notes TEXT NOT NULL DEFAULT '',
  payment_date TEXT NOT NULL DEFAULT (date('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')), recipient_name_snapshot TEXT NOT NULL DEFAULT '', recipient_upi_id_snapshot TEXT,
  UNIQUE (group_id, created_by_user_id, idempotency_key),
  UNIQUE (group_id, created_by_guest_member_id, idempotency_key),
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id, payer_participant_id) REFERENCES group_financial_participants(group_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id, receiver_participant_id) REFERENCES group_financial_participants(group_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by_guest_member_id) REFERENCES guest_members(id) ON DELETE RESTRICT,
  FOREIGN KEY (confirmed_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (source_legacy_settlement_id) REFERENCES settlements(id) ON DELETE RESTRICT,
  CHECK (payer_participant_id <> receiver_participant_id),
  CHECK (created_by_user_id IS NOT NULL OR created_by_guest_member_id IS NOT NULL),
  CHECK (NOT (created_by_user_id IS NOT NULL AND created_by_guest_member_id IS NOT NULL)),
  CHECK ((status = 'confirmed' AND
          ((confirmed_by_user_id IS NOT NULL AND confirmed_at IS NOT NULL) OR
           source_legacy_settlement_id IS NOT NULL)) OR status <> 'confirmed'),
  CHECK (payment_channel <> 'provider_verified' OR
         (provider_name IS NOT NULL AND provider_transaction_id IS NOT NULL))
);
INSERT INTO "group_financial_settlements" ("id","group_id","payer_participant_id","receiver_participant_id","amount_paise","payment_method","payment_channel","reference_code","provider_name","provider_transaction_id","evidence_reference","status","created_by_user_id","created_by_guest_member_id","source_legacy_settlement_id","idempotency_key","confirmed_by_user_id","confirmed_at","confirmation_method","confirmation_evidence_reference","confirmation_evidence_data_url","notes","payment_date","created_at","recipient_name_snapshot","recipient_upi_id_snapshot") VALUES(1,11,8,7,11000,'UPI','outside_manual','SU-11-B2C2482CD0D1',NULL,NULL,NULL,'pending',7,NULL,NULL,'27147b20-6855-4022-a73b-990c02362e55',NULL,NULL,NULL,NULL,NULL,'','2026-12-10','2026-12-10 01:36:25','Arzoo Hanagi',NULL);
CREATE TABLE group_financial_settlement_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  settlement_id INTEGER NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('created','outside_payment_reported','recipient_confirmed','admin_evidence_verified','provider_verified','reversed')),
  event_key TEXT NOT NULL UNIQUE,
  actor_user_id INTEGER,
  actor_guest_member_id INTEGER,
  payment_reference TEXT,
  evidence_reference TEXT,
  evidence_data_url TEXT,
  payment_method TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (settlement_id) REFERENCES group_financial_settlements(id) ON DELETE RESTRICT,
  FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (actor_guest_member_id) REFERENCES guest_members(id) ON DELETE RESTRICT,
  CHECK (actor_user_id IS NOT NULL OR actor_guest_member_id IS NOT NULL),
  CHECK (NOT (actor_user_id IS NOT NULL AND actor_guest_member_id IS NOT NULL))
);
INSERT INTO "group_financial_settlement_events" ("id","group_id","settlement_id","event_type","event_key","actor_user_id","actor_guest_member_id","payment_reference","evidence_reference","evidence_data_url","payment_method","created_at") VALUES(1,11,1,'created','settlement-created:11:7:27147b20-6855-4022-a73b-990c02362e55',7,NULL,'SU-11-B2C2482CD0D1',NULL,NULL,'UPI','2026-12-10 01:36:25');
CREATE TABLE guest_finance_claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guest_member_id INTEGER NOT NULL UNIQUE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  reserved_user_id INTEGER,
  reserved_at TEXT,
  consumed_at TEXT,
  converted_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (guest_member_id) REFERENCES guest_members(id) ON DELETE RESTRICT,
  FOREIGN KEY (reserved_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (converted_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CHECK ((reserved_user_id IS NULL) = (reserved_at IS NULL)),
  CHECK ((consumed_at IS NULL) = (converted_user_id IS NULL))
);
INSERT INTO "guest_finance_claims" ("id","guest_member_id","token_hash","expires_at","reserved_user_id","reserved_at","consumed_at","converted_user_id","created_at") VALUES(1,4,'e5985f42a21a8e95e2e1300ac5866b7c3acc2d7e72ea908406fc23d9fba90f23','2027-01-08 10:48:20',4,'2026-12-09 10:51:19','2026-12-09 10:51:19',4,'2026-12-09 10:48:20');
INSERT INTO "guest_finance_claims" ("id","guest_member_id","token_hash","expires_at","reserved_user_id","reserved_at","consumed_at","converted_user_id","created_at") VALUES(2,5,'d098ae88f4b44862fc8817fd737216e2aa7e241b11960216c964fb8008477f76','2027-01-08 15:27:32',NULL,NULL,NULL,NULL,'2026-12-09 15:27:32');
INSERT INTO "guest_finance_claims" ("id","guest_member_id","token_hash","expires_at","reserved_user_id","reserved_at","consumed_at","converted_user_id","created_at") VALUES(3,6,'760f0a0b5f6f61b5b70b390eebe6be2aac9d1ace108cc459857647db3cb5e25b','2027-01-09 00:57:48',7,'2026-12-10 01:00:17','2026-12-10 01:00:17',7,'2026-12-10 00:57:48');
CREATE TABLE group_finance_backfill_state (
  group_id INTEGER PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('pending','running','ready','blocked')),
  source_row_count INTEGER NOT NULL DEFAULT 0 CHECK (source_row_count >= 0),
  source_paise_checksum TEXT NOT NULL DEFAULT '',
  completed_at TEXT,
  error_code TEXT,
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT
);
INSERT INTO "group_finance_backfill_state" ("group_id","status","source_row_count","source_paise_checksum","completed_at","error_code") VALUES(5,'ready',0,'','2026-12-09 10:40:47',NULL);
INSERT INTO "group_finance_backfill_state" ("group_id","status","source_row_count","source_paise_checksum","completed_at","error_code") VALUES(6,'ready',0,'','2026-12-09 10:44:35',NULL);
INSERT INTO "group_finance_backfill_state" ("group_id","status","source_row_count","source_paise_checksum","completed_at","error_code") VALUES(7,'ready',0,'','2026-12-09 12:22:59',NULL);
INSERT INTO "group_finance_backfill_state" ("group_id","status","source_row_count","source_paise_checksum","completed_at","error_code") VALUES(8,'ready',0,'','2026-12-09 12:42:02',NULL);
INSERT INTO "group_finance_backfill_state" ("group_id","status","source_row_count","source_paise_checksum","completed_at","error_code") VALUES(10,'ready',0,'','2026-12-10 00:55:47',NULL);
INSERT INTO "group_finance_backfill_state" ("group_id","status","source_row_count","source_paise_checksum","completed_at","error_code") VALUES(11,'ready',0,'','2026-12-10 01:11:22',NULL);
INSERT INTO "group_finance_backfill_state" ("group_id","status","source_row_count","source_paise_checksum","completed_at","error_code") VALUES(12,'ready',0,'','2026-12-10 05:20:45',NULL);
CREATE TABLE group_finance_backfill_runs (
  group_id INTEGER PRIMARY KEY,
  phase TEXT NOT NULL CHECK (phase IN ('participants','expenses','settlements','reconcile','complete')),
  last_expense_id INTEGER NOT NULL DEFAULT 0 CHECK (last_expense_id >= 0),
  last_settlement_id INTEGER NOT NULL DEFAULT 0 CHECK (last_settlement_id >= 0),
  lease_token TEXT,
  lease_expires_at TEXT,
  started_by_user_id INTEGER,
  last_error_code TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')), fencing_generation INTEGER NOT NULL DEFAULT 0
  CHECK (fencing_generation >= 0),
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (started_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CHECK ((lease_token IS NULL) = (lease_expires_at IS NULL))
);
CREATE TABLE group_financial_settlement_legacy_details (
  settlement_id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL,
  source_legacy_settlement_id INTEGER NOT NULL UNIQUE,
  source_legacy_upi_uri TEXT NOT NULL DEFAULT '',
  FOREIGN KEY (settlement_id) REFERENCES group_financial_settlements(id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (source_legacy_settlement_id) REFERENCES settlements(id) ON DELETE RESTRICT
);
CREATE TABLE group_finance_write_control (
  group_id INTEGER PRIMARY KEY,
  phase TEXT NOT NULL CHECK (phase IN ('legacy','backfill','blocked','canonical')),
  generation INTEGER NOT NULL DEFAULT 0 CHECK (generation >= 0),
  settlement_mode TEXT NOT NULL DEFAULT 'legacy' CHECK (settlement_mode IN ('legacy','dual_write','canonical')),
  balances_ready INTEGER NOT NULL DEFAULT 0 CHECK (balances_ready IN (0,1)),
  block_reason TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (balances_ready=0 OR phase='canonical'),
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT
);
INSERT INTO "group_finance_write_control" ("group_id","phase","generation","settlement_mode","balances_ready","block_reason","updated_at") VALUES(1,'legacy',0,'legacy',0,NULL,'2026-12-09 10:19:03');
INSERT INTO "group_finance_write_control" ("group_id","phase","generation","settlement_mode","balances_ready","block_reason","updated_at") VALUES(2,'legacy',0,'legacy',0,NULL,'2026-12-09 10:19:03');
INSERT INTO "group_finance_write_control" ("group_id","phase","generation","settlement_mode","balances_ready","block_reason","updated_at") VALUES(3,'legacy',0,'legacy',0,NULL,'2026-12-09 10:19:03');
INSERT INTO "group_finance_write_control" ("group_id","phase","generation","settlement_mode","balances_ready","block_reason","updated_at") VALUES(4,'legacy',0,'legacy',0,NULL,'2026-12-09 10:19:03');
INSERT INTO "group_finance_write_control" ("group_id","phase","generation","settlement_mode","balances_ready","block_reason","updated_at") VALUES(5,'legacy',0,'legacy',0,NULL,'2026-12-09 10:40:47');
INSERT INTO "group_finance_write_control" ("group_id","phase","generation","settlement_mode","balances_ready","block_reason","updated_at") VALUES(6,'legacy',0,'legacy',0,NULL,'2026-12-09 10:44:35');
INSERT INTO "group_finance_write_control" ("group_id","phase","generation","settlement_mode","balances_ready","block_reason","updated_at") VALUES(7,'legacy',0,'legacy',0,NULL,'2026-12-09 12:22:59');
INSERT INTO "group_finance_write_control" ("group_id","phase","generation","settlement_mode","balances_ready","block_reason","updated_at") VALUES(8,'legacy',0,'legacy',0,NULL,'2026-12-09 12:42:02');
INSERT INTO "group_finance_write_control" ("group_id","phase","generation","settlement_mode","balances_ready","block_reason","updated_at") VALUES(10,'canonical',0,'canonical',1,NULL,'2026-12-10 00:55:47');
INSERT INTO "group_finance_write_control" ("group_id","phase","generation","settlement_mode","balances_ready","block_reason","updated_at") VALUES(11,'canonical',0,'canonical',1,NULL,'2026-12-10 01:11:22');
INSERT INTO "group_finance_write_control" ("group_id","phase","generation","settlement_mode","balances_ready","block_reason","updated_at") VALUES(12,'canonical',0,'canonical',1,NULL,'2026-12-10 05:20:45');
CREATE TABLE group_finance_write_operations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  actor_user_id INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  attempt_token TEXT NOT NULL UNIQUE,
  operation_type TEXT NOT NULL CHECK (operation_type IN
    ('expense_create','expense_edit','expense_archive','settlement_create','settlement_confirm','guest_conversion')),
  target_expense_id INTEGER,
  expected_version INTEGER,
  resulting_expense_id INTEGER,
  result_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(group_id,actor_user_id,idempotency_key),
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id,target_expense_id) REFERENCES group_financial_expenses(group_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id,resulting_expense_id) REFERENCES group_financial_expenses(group_id,id) ON DELETE RESTRICT
);
INSERT INTO "group_finance_write_operations" ("id","group_id","actor_user_id","idempotency_key","request_hash","attempt_token","operation_type","target_expense_id","expected_version","resulting_expense_id","result_json","created_at") VALUES(1,10,7,'guest-conversion:6','f9d61ccc3d39ec5755791957292820008c26ad35fdb57d18454da2085f4d58d4','c2afad5c-6f87-4fb7-9add-fd18d0dae90c','guest_conversion',NULL,NULL,NULL,'{"ok":true,"groupId":10,"alreadyMember":false}','2026-12-10 01:00:17');
INSERT INTO "group_finance_write_operations" ("id","group_id","actor_user_id","idempotency_key","request_hash","attempt_token","operation_type","target_expense_id","expected_version","resulting_expense_id","result_json","created_at") VALUES(2,11,7,'27147b20-6855-4022-a73b-990c02362e55','97de49b046c7f9506cc1978ad6034505021ae0220c4f02a676460196767c5de0','b2c2482c-d0d1-401e-9a64-ebb56250e264','settlement_create',NULL,NULL,NULL,'{"settlementId":1,"status":"pending","paymentReference":"SU-11-B2C2482CD0D1","upiUri":null,"amountPaise":11000.0,"recipientName":"Arzoo Hanagi","recipientUpiId":null}','2026-12-10 01:36:25');
CREATE TABLE group_financial_expense_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  prior_expense_id INTEGER NOT NULL,
  replacement_expense_id INTEGER NOT NULL,
  operation_id INTEGER NOT NULL UNIQUE,
  actor_user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(group_id,prior_expense_id),
  UNIQUE(group_id,replacement_expense_id),
  CHECK(prior_expense_id <> replacement_expense_id),
  FOREIGN KEY(group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY(group_id,prior_expense_id) REFERENCES group_financial_expenses(group_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(group_id,replacement_expense_id) REFERENCES group_financial_expenses(group_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(operation_id) REFERENCES group_finance_write_operations(id) ON DELETE RESTRICT,
  FOREIGN KEY(actor_user_id) REFERENCES users(id) ON DELETE RESTRICT
);
CREATE TABLE group_finance_writer_leases (
  group_id INTEGER PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  actor_user_id INTEGER NOT NULL,
  operation_type TEXT NOT NULL CHECK (operation_type IN
    ('expense_create','expense_edit','expense_archive','settlement_create','settlement_confirm','guest_conversion')),
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE RESTRICT
);
CREATE TABLE group_legacy_financial_operations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  actor_user_id INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  operation_type TEXT NOT NULL CHECK(operation_type IN ('expense_create','expense_edit','expense_archive','settlement_create','settlement_confirm','guest_conversion')),
  target_expense_id INTEGER,
  planned_expense_id INTEGER,
  planned_settlement_id INTEGER,
  result_expense_id INTEGER,
  result_settlement_id INTEGER,
  result_json TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT(datetime('now')),
  UNIQUE(group_id,actor_user_id,idempotency_key),
  FOREIGN KEY(group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY(actor_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY(target_expense_id) REFERENCES expenses(id) ON DELETE RESTRICT,
  FOREIGN KEY(result_expense_id) REFERENCES expenses(id) ON DELETE RESTRICT,
  FOREIGN KEY(result_settlement_id) REFERENCES settlements(id) ON DELETE RESTRICT,
  CHECK((completed_at IS NULL)=(result_json IS NULL))
);
INSERT INTO "group_legacy_financial_operations" ("id","group_id","actor_user_id","idempotency_key","request_hash","operation_type","target_expense_id","planned_expense_id","planned_settlement_id","result_expense_id","result_settlement_id","result_json","completed_at","created_at") VALUES(1,6,1,'fa0610c9-e8d9-4f05-aef1-9bb07e9e56e6','4dbade46021694b5c4c63b4af7f82800ebe07ce5b1d75f93d38a6a4ee84bc095','expense_create',NULL,NULL,NULL,2,NULL,'{"expenseId":2,"computed":{"subtotalPaise":539000,"taxPaise":0,"tipPaise":0,"discountPaise":0,"totalPaise":539000,"remainderPaise":0,"splits":[{"userId":1,"owedPaise":247000,"itemSubtotalPaise":247000,"sharedChargesPaise":0,"shareMeta":"items:247000,adj:0"},{"userId":4,"owedPaise":292000,"itemSubtotalPaise":292000,"sharedChargesPaise":0,"shareMeta":"items:292000,adj:0"}]}}','2026-12-09 11:50:04','2026-12-09 11:50:04');
INSERT INTO "group_legacy_financial_operations" ("id","group_id","actor_user_id","idempotency_key","request_hash","operation_type","target_expense_id","planned_expense_id","planned_settlement_id","result_expense_id","result_settlement_id","result_json","completed_at","created_at") VALUES(2,6,4,'d23d1c56-f3ac-4035-94c5-7adb77d2b728','a43ebe5a51760a78455d49f25d9979104f18e969cc1e2307bba5df7c1e7b5875','expense_create',NULL,NULL,NULL,3,NULL,'{"expenseId":3,"computed":{"subtotalPaise":30000,"taxPaise":0,"tipPaise":0,"discountPaise":0,"totalPaise":30000,"remainderPaise":0,"splits":[{"userId":1,"owedPaise":15000,"itemSubtotalPaise":15000,"sharedChargesPaise":0,"shareMeta":"items:15000,adj:0"},{"userId":4,"owedPaise":15000,"itemSubtotalPaise":15000,"sharedChargesPaise":0,"shareMeta":"items:15000,adj:0"}]}}','2026-12-09 12:02:13','2026-12-09 12:02:13');
INSERT INTO "group_legacy_financial_operations" ("id","group_id","actor_user_id","idempotency_key","request_hash","operation_type","target_expense_id","planned_expense_id","planned_settlement_id","result_expense_id","result_settlement_id","result_json","completed_at","created_at") VALUES(3,6,4,'80428b09-2f82-4882-bc14-1c65eec8badf','c9eac652f02cb8e2e8c21eee5fa3c4af17c3a6b52d0b737ec4d112482834ec96','settlement_create',NULL,NULL,NULL,NULL,1,'{"settlementId":1,"status":"recorded"}','2026-12-09 12:04:11','2026-12-09 12:04:11');
INSERT INTO "group_legacy_financial_operations" ("id","group_id","actor_user_id","idempotency_key","request_hash","operation_type","target_expense_id","planned_expense_id","planned_settlement_id","result_expense_id","result_settlement_id","result_json","completed_at","created_at") VALUES(4,6,1,'settlement-confirm-1','23bcdf35b9adf29f03f11540657c2208c1b3db639258817ef5cbe1c842dc3b44','settlement_confirm',NULL,NULL,NULL,NULL,1,'{"ok":true,"status":"confirmed"}','2026-12-09 12:08:25','2026-12-09 12:08:25');
INSERT INTO "group_legacy_financial_operations" ("id","group_id","actor_user_id","idempotency_key","request_hash","operation_type","target_expense_id","planned_expense_id","planned_settlement_id","result_expense_id","result_settlement_id","result_json","completed_at","created_at") VALUES(5,8,1,'6fcebac9-3618-495a-864e-504c1b18218c','1b434f8279081f2268c08b9914f8eb963d2d7b5fc7c77e91a99972953f1a9834','expense_create',NULL,NULL,NULL,4,NULL,'{"expenseId":4,"computed":{"subtotalPaise":86000,"taxPaise":0,"tipPaise":0,"discountPaise":0,"totalPaise":86000,"remainderPaise":0,"splits":[{"userId":1,"owedPaise":43000,"itemSubtotalPaise":43000,"sharedChargesPaise":0,"shareMeta":"items:43000,adj:0"},{"userId":4,"owedPaise":43000,"itemSubtotalPaise":43000,"sharedChargesPaise":0,"shareMeta":"items:43000,adj:0"}]}}','2026-12-09 12:47:36','2026-12-09 12:47:36');
INSERT INTO "group_legacy_financial_operations" ("id","group_id","actor_user_id","idempotency_key","request_hash","operation_type","target_expense_id","planned_expense_id","planned_settlement_id","result_expense_id","result_settlement_id","result_json","completed_at","created_at") VALUES(6,8,4,'96d02c3b-11d8-4ed8-b4a0-6cadab88dd5c','c63f6a15fcfe678cb91d71db4f6f61e0f092da957b96151ed5702fad90092063','expense_create',NULL,NULL,NULL,5,NULL,'{"expenseId":5,"computed":{"subtotalPaise":62000,"taxPaise":0,"tipPaise":0,"discountPaise":0,"totalPaise":62000,"remainderPaise":0,"splits":[{"userId":4,"owedPaise":56000,"itemSubtotalPaise":56000,"sharedChargesPaise":0,"shareMeta":"items:56000,adj:0"},{"userId":1,"owedPaise":6000,"itemSubtotalPaise":6000,"sharedChargesPaise":0,"shareMeta":"items:6000,adj:0"}]}}','2026-12-09 12:49:39','2026-12-09 12:49:39');
CREATE TABLE legacy_expense_revision_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  expense_id INTEGER NOT NULL,
  prior_version INTEGER NOT NULL CHECK (prior_version >= 1),
  operation_id INTEGER NOT NULL UNIQUE,
  actor_user_id INTEGER NOT NULL,
  expense_json TEXT NOT NULL CHECK (json_valid(expense_json)),
  children_json TEXT NOT NULL CHECK (json_valid(children_json)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (group_id, expense_id, prior_version),
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (expense_id) REFERENCES expenses(id) ON DELETE RESTRICT,
  FOREIGN KEY (operation_id) REFERENCES group_legacy_financial_operations(id) ON DELETE RESTRICT,
  FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE RESTRICT
);
CREATE TABLE group_finance_recovery_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  actor_user_id INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('inspect','fence_abandoned_backfill','mark_uncertain_blocked','block_legacy_writer_group')),
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  inspected_phase TEXT,
  inspected_backfill_generation INTEGER,
  inspected_lease_token_hash TEXT,
  inspected_operation_id INTEGER,
  inspected_writer_actor_user_id INTEGER,
  inspected_writer_operation_type TEXT,
  inspected_writer_started_at TEXT,
  outcome TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (group_id,actor_user_id,idempotency_key),
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  FOREIGN KEY (inspected_operation_id) REFERENCES group_legacy_financial_operations(id) ON DELETE RESTRICT,
  FOREIGN KEY (inspected_writer_actor_user_id) REFERENCES users(id) ON DELETE RESTRICT
);
DELETE FROM sqlite_sequence;
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('users',8);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('notifications',18);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('sessions',23);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('groups',12);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('group_members',18);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('activity_logs',26);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('expenses',5);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('expense_items',16);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('item_consumers',25);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('expense_splits',10);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('invitations',32);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('personal_transactions',6);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('personal_budgets',1);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('trip_ledgers',4);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('trip_ledger_participants',10);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('trip_ledger_expenses',4);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('trip_ledger_items',9);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('trip_ledger_item_consumers',19);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('trip_ledger_shares',10);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('trip_ledger_settlements',4);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('d1_migrations',16);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('email_invite_usage',4);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('guest_sessions',15);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('guest_members',6);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('invitation_events',35);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('guest_finance_claims',3);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('group_financial_participants',10);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('group_legacy_financial_operations',6);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('settlements',1);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('group_finance_write_operations',2);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('group_financial_expenses',3);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('group_financial_expense_shares',6);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('group_financial_expense_items',7);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('group_financial_item_consumers',10);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('group_financial_settlements',1);
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('group_financial_settlement_events',1);
CREATE INDEX idx_guest_sessions_expiry ON guest_sessions(expires_at);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_group_members_user ON group_members(user_id);
CREATE INDEX idx_expenses_group_date ON expenses(group_id, expense_date);
CREATE INDEX idx_expense_splits_user ON expense_splits(user_id);
CREATE INDEX idx_settlements_group_status ON settlements(group_id, status);
CREATE INDEX idx_notifications_user_read ON notifications(user_id, is_read);
CREATE INDEX idx_activity_group ON activity_logs(group_id, created_at);
CREATE INDEX idx_trip_ledger_participants_ledger ON trip_ledger_participants(ledger_id);
CREATE INDEX idx_trip_ledger_expenses_ledger_date ON trip_ledger_expenses(ledger_id, expense_date, id);
CREATE INDEX idx_trip_ledger_items_expense ON trip_ledger_items(expense_id, id);
CREATE INDEX idx_trip_ledger_item_consumers_item ON trip_ledger_item_consumers(item_id, participant_id);
CREATE INDEX idx_trip_ledger_item_consumers_participant ON trip_ledger_item_consumers(participant_id, item_id);
CREATE INDEX idx_trip_ledger_shares_expense ON trip_ledger_shares(expense_id, participant_id);
CREATE INDEX idx_trip_ledger_settlements_ledger ON trip_ledger_settlements(ledger_id, settlement_date, id);
CREATE INDEX idx_personal_tx_user_date ON personal_transactions(user_id, transaction_date);
CREATE INDEX idx_personal_tx_user_type ON personal_transactions(user_id, type);
CREATE INDEX idx_manual_balances_user_trip ON manual_balances(user_id, trip_ledger_id);
CREATE INDEX idx_external_participants_user ON external_participants(user_id, trip_ledger_id);
CREATE UNIQUE INDEX idx_users_phone ON users(phone) WHERE phone IS NOT NULL;
CREATE INDEX idx_invitations_group_status ON invitations(group_id, status);
CREATE INDEX idx_guest_members_group ON guest_members(group_id, joined_at);
CREATE INDEX idx_email_invite_usage_user_day ON email_invite_usage(user_id, created_at);
CREATE INDEX idx_expense_item_payers_user ON expense_item_payers(paid_by_user_id, item_id);
CREATE INDEX idx_invitation_events_group_time
  ON invitation_events(group_id, created_at, id);
CREATE INDEX idx_invitation_events_invitation_type
  ON invitation_events(invitation_id, event_type, created_at);
CREATE UNIQUE INDEX ux_gfp_group_user
  ON group_financial_participants(group_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX ux_gfp_group_guest
  ON group_financial_participants(group_id, guest_member_id) WHERE guest_member_id IS NOT NULL;
CREATE INDEX idx_gfp_canonical
  ON group_financial_participants(group_id, canonical_participant_id);
CREATE INDEX idx_gfe_group_date ON group_financial_expenses(group_id, expense_date, id);
CREATE INDEX idx_gfe_group_payer ON group_financial_expenses(group_id, paid_by_participant_id);
CREATE INDEX idx_gfei_expense ON group_financial_expense_items(expense_id, id);
CREATE UNIQUE INDEX ux_gfei_client_key ON group_financial_expense_items(group_id, expense_id, client_key) WHERE client_key IS NOT NULL;
CREATE INDEX idx_gfes_participant ON group_financial_expense_shares(participant_id, expense_id);
CREATE INDEX idx_gfic_participant ON group_financial_item_consumers(participant_id, item_id);
CREATE INDEX idx_gfip_payer ON group_financial_item_payers(payer_participant_id, item_id);
CREATE INDEX idx_gfs_group_status ON group_financial_settlements(group_id, status, created_at);
CREATE INDEX idx_gfs_payer ON group_financial_settlements(payer_participant_id, group_id);
CREATE INDEX idx_gfs_receiver ON group_financial_settlements(receiver_participant_id, group_id);
CREATE INDEX idx_gfse_settlement_time ON group_financial_settlement_events(settlement_id,created_at,id);
CREATE INDEX idx_gfse_group_time ON group_financial_settlement_events(group_id,created_at,id);
CREATE INDEX idx_gfc_expiry ON guest_finance_claims(expires_at, consumed_at);
CREATE INDEX idx_gfbs_status ON group_finance_backfill_state(status, group_id);
CREATE INDEX idx_gffbr_lease ON group_finance_backfill_runs(lease_expires_at, group_id);
CREATE INDEX idx_gfsld_group ON group_financial_settlement_legacy_details(group_id, settlement_id);
CREATE INDEX idx_gfwc_phase ON group_finance_write_control(phase,group_id);
CREATE INDEX idx_gfwo_group_created ON group_finance_write_operations(group_id,created_at,id);
CREATE INDEX idx_gfwo_expense ON group_finance_write_operations(group_id,target_expense_id,id);
CREATE INDEX idx_gffer_replacement ON group_financial_expense_revisions(group_id,replacement_expense_id);
CREATE INDEX idx_gfwl_actor_time ON group_finance_writer_leases(actor_user_id,started_at);
CREATE UNIQUE INDEX ux_expense_items_client_key
  ON expense_items(expense_id,client_key) WHERE client_key IS NOT NULL;
CREATE INDEX idx_expenses_group_active_date
  ON expenses(group_id,archived_at,expense_date,id);
CREATE INDEX idx_glfo_group_created ON group_legacy_financial_operations(group_id,created_at,id);
CREATE INDEX idx_gfe_group_active_version
  ON group_financial_expenses(group_id, archived_at, version, id);
CREATE UNIQUE INDEX idx_settlements_idempotency
  ON settlements(group_id,created_by,idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX ux_expenses_financial_operation
  ON expenses(financial_operation_id) WHERE financial_operation_id IS NOT NULL;
CREATE INDEX idx_legacy_expense_revisions_expense
  ON legacy_expense_revision_snapshots(group_id, expense_id, prior_version);
CREATE INDEX idx_group_finance_recovery_group_time
  ON group_finance_recovery_events(group_id,created_at,id);
CREATE TRIGGER trg_legacy_expense_revision_snapshots_no_update
BEFORE UPDATE ON legacy_expense_revision_snapshots
BEGIN
  SELECT RAISE(ABORT, 'historical expense revision snapshots are immutable');
END;
CREATE TRIGGER trg_legacy_expense_revision_snapshots_no_delete
BEFORE DELETE ON legacy_expense_revision_snapshots
BEGIN
  SELECT RAISE(ABORT, 'historical expense revision snapshots are immutable');
END;
