-- SettleUp Live Demo seed data for the isolated settleup-demo-db database.
-- Run ONLY after applying this project's migrations to settleup-demo-db.
-- This file is intended for a newly-created, empty demo database, never production.

INSERT INTO users (id, full_name, email, password_hash, upi_id, is_demo) VALUES
(1, 'Aarav Sharma', 'aarav@settleup.app', 'settleup-demo-2026-fixed-salt:8b2377b9ffa723ec2d44567e0291a7374dfe8d3d29e176520b93fbf4e865dbac970dc184725c26c15863c6e39a9be83794164f6d4817179be4f6d131021cec6f', 'aarav.sharma@okaxis', 1),
(2, 'Diya Nair', 'diya@settleup.app', 'settleup-demo-2026-fixed-salt:8b2377b9ffa723ec2d44567e0291a7374dfe8d3d29e176520b93fbf4e865dbac970dc184725c26c15863c6e39a9be83794164f6d4817179be4f6d131021cec6f', 'diya.nair@okicici', 1),
(3, 'Rohan Kulkarni', 'rohan@settleup.app', 'settleup-demo-2026-fixed-salt:8b2377b9ffa723ec2d44567e0291a7374dfe8d3d29e176520b93fbf4e865dbac970dc184725c26c15863c6e39a9be83794164f6d4817179be4f6d131021cec6f', 'rohan.k@ybl', 1),
(4, 'Meera Iyer', 'meera@settleup.app', 'settleup-demo-2026-fixed-salt:8b2377b9ffa723ec2d44567e0291a7374dfe8d3d29e176520b93fbf4e865dbac970dc184725c26c15863c6e39a9be83794164f6d4817179be4f6d131021cec6f', 'meera.iyer@okhdfcbank', 1),
(5, 'Kabir Verma', 'kabir@settleup.app', 'settleup-demo-2026-fixed-salt:8b2377b9ffa723ec2d44567e0291a7374dfe8d3d29e176520b93fbf4e865dbac970dc184725c26c15863c6e39a9be83794164f6d4817179be4f6d131021cec6f', 'kabir.v@paytm', 1);

INSERT INTO user_preferences (user_id, onboarding_completed) VALUES (1,1),(2,1),(3,1),(4,1),(5,1);
INSERT INTO groups (id,name,description,category,cover_color,created_by) VALUES
(1,'Campus Chai & Snacks','Post-lab canteen runs and evening tea splits among our 5-person CSE project team.','Friends','#065F46',1),
(2,'Flat 402 — Indiranagar','Shared rent, broadband, electricity, and weekly groceries.','Home & Roommates','#0F172A',1),
(3,'Goa Semester Break','Train tickets, beach shack dinners, scooter rentals, and homestay booking.','Travel','#047857',2);
INSERT INTO group_members (group_id,user_id,role) VALUES
(1,1,'admin'),(1,2,'member'),(1,3,'member'),(1,4,'member'),(1,5,'member'),
(3,1,'member'),(3,2,'admin'),(3,3,'member'),(3,4,'member'),(3,5,'member'),
(2,1,'admin'),(2,3,'member'),(2,5,'member');
INSERT INTO invitations (id,group_id,invited_by,token,status,max_uses,expires_at) VALUES
(1,1,1,'c16ba146073346f27290ff2bb7832d98edc0739121789d181adc8281e3beefcd','pending',25,datetime('now','+30 days'));

INSERT INTO expenses (id,group_id,paid_by_user_id,created_by_user_id,title,description,category,split_method,subtotal_paise,tax_paise,tip_paise,discount_paise,total_paise,expense_date) VALUES
(1,1,1,1,'Udupi Cafe Evening Break','4 cutting teas, 1 cold brew coffee for Kabir, and 5 plate samosas shared by all.','Food','itemized',37000,0,0,0,37000,date('now','-2 days')),
(2,2,3,3,'BESCOM Electricity + ACT Fiber','Monthly power bill ₹2,250 + 300Mbps fiber ₹1,200.','Utilities','equal',345000,0,0,0,345000,date('now','-8 days')),
(3,2,1,1,'BigBasket Weekly Groceries','Fresh produce, milk, oats, and Kabir protein bars.','Groceries','exact',184000,0,0,0,184000,date('now','-5 days')),
(4,3,2,2,'Anjuna Heritage Villa (2 Nights)','Advance booking for 5 guests near Vagator.','Accommodation','equal',1500000,0,0,0,1500000,date('now','-22 days')),
(5,3,1,1,'3 Activa Scooters + Petrol','48-hour rental for North Goa coastal ride.','Transportation','equal',350000,0,0,0,350000,date('now','-18 days')),
(6,3,4,4,'Thalassa Coastal Dinner','Group farewell dinner overlooking the bay.','Entertainment','equal',420000,0,0,0,420000,date('now','-42 days'));

INSERT INTO expense_items (id,expense_id,name,unit_price_paise,quantity,total_paise) VALUES
(1,1,'Masala Chai (4 cups)',2500,4,10000),
(2,1,'Iced Espresso Coffee',12000,1,12000),
(3,1,'Crispy Samosas (5 pcs)',3000,5,15000);
INSERT INTO item_consumers (item_id,user_id,share_weight) VALUES
(1,1,1),(1,2,1),(1,3,1),(1,4,1),(2,5,1),(3,1,1),(3,2,1),(3,3,1),(3,4,1),(3,5,1);
INSERT INTO expense_splits (expense_id,user_id,owed_paise,item_subtotal_paise,shared_charges_paise,share_meta) VALUES
(1,1,5500,5500,0,'items:5500,adj:0'),(1,2,5500,5500,0,'items:5500,adj:0'),(1,3,5500,5500,0,'items:5500,adj:0'),(1,4,5500,5500,0,'items:5500,adj:0'),(1,5,15000,15000,0,'items:15000,adj:0'),
(2,1,115000,115000,0,'equal:1/3'),(2,3,115000,115000,0,'equal:1/3'),(2,5,115000,115000,0,'equal:1/3'),
(3,1,52000,52000,0,'exact:52000'),(3,3,52000,52000,0,'exact:52000'),(3,5,80000,80000,0,'exact:80000'),
(4,1,300000,300000,0,'equal:1/5'),(4,2,300000,300000,0,'equal:1/5'),(4,3,300000,300000,0,'equal:1/5'),(4,4,300000,300000,0,'equal:1/5'),(4,5,300000,300000,0,'equal:1/5'),
(5,1,70000,70000,0,'equal:1/5'),(5,2,70000,70000,0,'equal:1/5'),(5,3,70000,70000,0,'equal:1/5'),(5,4,70000,70000,0,'equal:1/5'),(5,5,70000,70000,0,'equal:1/5'),
(6,1,84000,84000,0,'equal:1/5'),(6,2,84000,84000,0,'equal:1/5'),(6,3,84000,84000,0,'equal:1/5'),(6,4,84000,84000,0,'equal:1/5'),(6,5,84000,84000,0,'equal:1/5');

INSERT INTO settlements (id,group_id,payer_user_id,receiver_user_id,amount_paise,payment_method,reference_code,status,notes,created_by,confirmed_at) VALUES
(1,3,5,2,300000,'UPI','UTR431982019442','confirmed','Villa share settled via GPay',5,datetime('now','-15 days')),
(2,2,1,3,50000,'UPI','UTR432001928311','recorded','Partial electricity share sent via PhonePe',1,NULL);
INSERT INTO activity_logs (group_id,user_id,action,entity_type,entity_id,summary) VALUES
(1,1,'expense_created','expense',1,'Aarav Sharma logged itemised bill "Udupi Cafe Evening Break" (₹370.00)'),
(2,3,'expense_created','expense',2,'Rohan Kulkarni logged "BESCOM Electricity + ACT Fiber" (₹3,450.00)'),
(3,5,'settlement_confirmed','settlement',1,'Kabir Verma settled ₹3,000.00 with Diya Nair');
INSERT INTO notifications (user_id,group_id,type,title,message,link_path) VALUES
(1,2,'settlement_recorded','Settlement awaiting confirmation','Your ₹500.00 UPI payment to Rohan Kulkarni is awaiting his confirmation.','/settlements'),
(1,1,'expense_added','Itemised split verified','Udupi Cafe Evening Break (₹370.00) is split across 5 friends. Kabir owes ₹150.00.','/expenses');

INSERT INTO personal_transactions (id,user_id,title,amount_paise,type,category,transaction_date,notes,payment_method) VALUES
(1,1,'Monthly Stipend & Freelance',2200000,'income','Salary & stipend',date('now','-12 days'),'Monthly internship stipend','Bank Transfer'),
(2,1,'BESCOM Electricity Share',150000,'expense','Electricity and utilities',date('now','-9 days'),'Home power bill','UPI'),
(3,1,'Weekly Groceries & Milk',200000,'expense','Food and groceries',date('now','-6 days'),'Fresh vegetables & pantry','UPI'),
(4,1,'Metro & Bus Pass',80000,'expense','Transportation',date('now','-4 days'),'Monthly transit recharge','Debit Card'),
(5,1,'Bookstore & Lab Notebook',120000,'expense','Education',date('now','-2 days'),'Semester reference book','UPI'),
(6,1,'Weekend Movie & Dinner',95000,'expense','Entertainment',date('now','-1 day'),'Personal outing','UPI'),
(7,1,'Last Month Stipend',1800000,'income','Salary & stipend',date('now','-40 days'),'Previous month stipend','Bank Transfer'),
(8,1,'Hostel & Room Rent',650000,'expense','Rent and accommodation',date('now','-35 days'),'Monthly accommodation','Bank Transfer');
INSERT INTO personal_budgets (id,user_id,scope,category,period,limit_paise) VALUES (1,1,'overall','','monthly',1400000);
INSERT INTO personal_savings_goals (id,user_id,title,target_paise,current_saved_paise,target_date,notes) VALUES (1,1,'Emergency Laptop Fund',4500000,1555000,date('now','+120 days'),'Building steady semester savings');

INSERT INTO trip_ledgers (id,user_id,title,description,event_date) VALUES
(1,1,'Coorg Industrial Visit Bus','External classmates who joined the trip without SettleUp accounts.',date('now','-3 days'));
INSERT INTO external_participants (id,user_id,trip_ledger_id,display_name,phone,notes) VALUES
(1,1,1,'Bunny','+919800000001','External classmate'),
(2,1,1,'Rahul','+919800000002','External classmate'),
(3,1,1,'Priya','+919800000003','Bus coordinator');
INSERT INTO manual_balances (id,user_id,trip_ledger_id,external_participant_id,person_name,contact_ref,participant_type,direction,amount_paise,settled_paise,status,trip_name,description,entry_date) VALUES
(1,1,1,1,'Bunny','+919800000001','external','to_pay',50000,0,'pending','Coorg Industrial Visit Bus','Bus seat & toll contribution',date('now','-3 days')),
(2,1,1,2,'Rahul','+919800000002','external','to_pay',80000,0,'pending','Coorg Industrial Visit Bus','Homestay deposit share',date('now','-3 days')),
(3,1,1,3,'Priya','+919800000003','external','to_receive',100000,0,'pending','Coorg Industrial Visit Bus','Paid driver advance upfront',date('now','-3 days')),
(4,1,1,NULL,'Aarav Sharma','aarav@settleup.app','external','to_receive',30000,0,'pending','Coorg Industrial Visit Bus','Paid highway snacks',date('now','-3 days'));
