import os
from flask import Flask, redirect, render_template, request, url_for
from flasgger import Swagger
from routes.ml_routes import ml_bp
from routes.file_routes import file_bp
from routes.log_routes import log_bp

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEMPLATE_FOLDER = os.path.join(BASE_DIR, "frontend", "templates")
STATIC_FOLDER = os.path.join(BASE_DIR, "frontend", "static")

app = Flask(
    __name__,
    template_folder=TEMPLATE_FOLDER,
    static_folder=STATIC_FOLDER,
    static_url_path="/assets"
)


def nav_class(endpoint):
    return "nav-item active" if request.endpoint == endpoint else "nav-item"


@app.context_processor
def inject_nav_class():
    return {"nav_class": nav_class}


# Configuration Swagger
swagger_config = {
    "headers": [],
    "specs": [
        {
            "endpoint": "apispec",
            "route": "/apispec.json",
            "rule_filter": lambda rule: True,
            "model_filter": lambda tag: True,
        }
    ],
    "swagger_ui": True,
    "specs_route": "/apidocs/"
}

Swagger(app, config=swagger_config)

# Enregistrement des Blueprints
app.register_blueprint(file_bp, url_prefix="/api/files")
app.register_blueprint(log_bp, url_prefix="/api/logs")
app.register_blueprint(ml_bp, url_prefix="/api/ml")


@app.route("/upload", methods=["GET"])
def upload():
    return render_template("upload.html")


@app.route("/explorer", methods=["GET"])
def explorer():
    return render_template("explorer.html")


@app.route("/dashboard", methods=["GET"])
def dashboard():
    return render_template("dashboard.html")


@app.route("/", methods=["GET"])
def index():
    return redirect(url_for("dashboard"))


@app.route("/analytics", methods=["GET"])
def analytics():
    return render_template("analytics.html")


@app.route("/history", methods=["GET"])
def activity_history():
    return render_template("history.html")


@app.route("/settings", methods=["GET"])
def settings():
    return render_template("settings.html")


@app.route("/predictions", methods=["GET"])
def predictions():
    return render_template("predictions.html")


if __name__ == "__main__":
    app.run(debug=True, port=5000)
