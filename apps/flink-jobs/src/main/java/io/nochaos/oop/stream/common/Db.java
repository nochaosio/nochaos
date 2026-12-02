package io.nochaos.oop.stream.common;

import java.sql.Connection;
import java.sql.SQLException;
import java.util.Properties;

/**
 * Opens PostgreSQL connections with the driver instantiated directly:
 * DriverManager does not see drivers loaded by Flink's user-code classloader.
 */
public final class Db {
    private static final org.postgresql.Driver DRIVER = new org.postgresql.Driver();

    private Db() {}

    public static Connection connect() throws SQLException {
        Properties p = new Properties();
        p.setProperty("user", Env.jdbcUser());
        p.setProperty("password", Env.jdbcPassword());
        p.setProperty("ApplicationName", "oop-flink");
        Connection c = DRIVER.connect(Env.jdbcUrl(), p);
        if (c == null) throw new SQLException("unsupported JDBC URL: " + Env.jdbcUrl());
        return c;
    }
}
