UPDATE `articles` SET `read_at` = `created_at` WHERE `is_read` = 1 AND `read_at` IS NULL;
